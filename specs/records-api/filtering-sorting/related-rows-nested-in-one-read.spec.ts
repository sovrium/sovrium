/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for related rows nested in one read (`expand`)
 *
 * User story: docs/user-stories/as-developer/records-api/filtering-sorting.md
 *   (US-RECORDS-API-FILTERING-SORTING-EXPAND)
 * Decision: docs/user-stories/decisions.md (DEC-1560)
 *
 * `expand` names relationship fields of the table read; each record gains
 * `_expanded`, keyed by field name, holding the linked record (to-one), or the
 * list of linked records (many-to-many, and the rows of another table pointing
 * back through a one-to-many). Every embedded record is read under the read
 * rules of ITS OWN table for the same caller, never the parent's.
 *
 * The order desk below carries one rule of each kind on each relationship
 * kind, so every criterion has a control on the same boot:
 *
 *   relationship        kind          its table's rules (for a member)
 *   orders.customer     to-one        row rule: visibility = team; email admin-only
 *   orders.tags         many-to-many  row rule: visibility = team; internal_note admin-only
 *   orders.lines        one-to-many   row rule: status != cancelled; unit_cost admin-only
 *   orders.invoice      to-one        table read by admins only
 *   orders.payments     one-to-many   table read by admins only
 *   orders.referrer     to-one        the PARENT field is admin-only
 *
 * Seeding goes through the records API as an admin, who reads and writes every
 * row, so the links (the many-to-many junction included) are written by the
 * product itself. Table ids 301..307 are disjoint from every other fixture in
 * this directory.
 */

const ADMIN = { email: 'admin@orderdesk.example', password: 'AdminDesk123!', name: 'Inès Admin' }
const MEMBER = {
  email: 'member@orderdesk.example',
  password: 'MemberDesk123!',
  name: 'Théo Member',
}

/** A member reads every table but `invoices` and `payments`, each under its own rules. */
const READ_FOR_EVERYONE = {
  read: 'authenticated',
  create: ['admin'],
  update: ['admin'],
  delete: ['admin'],
} as const

const ORDER_DESK = {
  name: 'order-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 301,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email' },
        { id: 3, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: {
        ...READ_FOR_EVERYONE,
        fields: [{ field: 'email', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq', value: 'team' } },
      },
    },
    {
      id: 302,
      name: 'tags',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'visibility', type: 'single-line-text' },
        { id: 3, name: 'internal_note', type: 'single-line-text' },
        {
          id: 4,
          name: 'orders',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'many-to-many',
          reciprocalField: 'tags',
        },
      ],
      permissions: {
        ...READ_FOR_EVERYONE,
        fields: [{ field: 'internal_note', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq', value: 'team' } },
      },
    },
    {
      id: 303,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 304,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'customer',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
          reciprocalField: 'orders',
        },
        {
          id: 4,
          name: 'lines',
          type: 'relationship',
          relatedTable: 'order_lines',
          relationType: 'one-to-many',
          foreignKey: 'purchase_order',
        },
        {
          id: 5,
          name: 'invoice',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'many-to-one',
        },
        {
          id: 6,
          name: 'payments',
          type: 'relationship',
          relatedTable: 'payments',
          relationType: 'one-to-many',
          foreignKey: 'purchase_order',
        },
        {
          id: 7,
          name: 'referrer',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
      ],
      permissions: {
        ...READ_FOR_EVERYONE,
        fields: [{ field: 'referrer', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 305,
      name: 'order_lines',
      fields: [
        { id: 1, name: 'product', type: 'single-line-text', required: true },
        { id: 2, name: 'quantity', type: 'integer' },
        { id: 3, name: 'unit_cost', type: 'decimal' },
        { id: 4, name: 'status', type: 'single-line-text' },
        {
          id: 5,
          name: 'purchase_order',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'many-to-one',
        },
      ],
      permissions: {
        ...READ_FOR_EVERYONE,
        fields: [{ field: 'unit_cost', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq', value: 'cancelled' } },
      },
    },
    {
      id: 306,
      name: 'payments',
      fields: [
        { id: 1, name: 'method', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
        {
          id: 3,
          name: 'purchase_order',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
} as const

/** The ids the seed wrote, as the records API returned them. */
interface DeskIds {
  readonly atelierNord: string
  readonly brasserieMartin: string
  readonly urgent: string
  readonly litigation: string
  readonly invoice: string
  readonly po1001: string
  readonly po1002: string
  readonly po1003: string
  readonly oakTable: string
  readonly ashChair: string
  readonly linenRunner: string
}

interface EmbeddedRecord {
  readonly id: string
  readonly fields: Record<string, unknown>
  readonly [block: `_${string}`]: unknown
}

interface DeskRecord {
  readonly id: string
  readonly fields: Record<string, unknown>
  readonly _expanded?: Record<string, EmbeddedRecord | readonly EmbeddedRecord[] | null>
}

/** Create one record as the signed-in admin and return its id. */
const create = async (
  request: APIRequestContext,
  table: string,
  fields: Record<string, unknown>
): Promise<string> => {
  const response = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), `seeding ${table}`).toBe(201)
  return String((await response.json()).id)
}

/**
 * Seed the desk as the signed-in admin.
 *
 * PO-1001 links a readable and a hidden tag, two confirmed lines and a
 * cancelled one, an invoice and a payment, and a referrer; PO-1002 links the
 * customer a member's row rule hides; PO-1003 links nothing.
 */
const seedDesk = async (request: APIRequestContext): Promise<DeskIds> => {
  const atelierNord = await create(request, 'customers', {
    name: 'Atelier Nord',
    email: 'contact@ateliernord.example',
    visibility: 'team',
  })
  const brasserieMartin = await create(request, 'customers', {
    name: 'Brasserie Martin',
    email: 'achats@brasseriemartin.example',
    visibility: 'key-account',
  })
  const urgent = await create(request, 'tags', {
    name: 'urgent',
    visibility: 'team',
    internal_note: 'deliver before Friday',
  })
  const litigation = await create(request, 'tags', {
    name: 'litigation',
    visibility: 'internal',
    internal_note: 'disputed with the carrier',
  })
  const invoice = await create(request, 'invoices', { number: 'F-2026-0412', amount: 1260 })
  const po1001 = await create(request, 'orders', {
    reference: 'PO-1001',
    customer: atelierNord,
    tags: [urgent, litigation],
    invoice,
    referrer: brasserieMartin,
  })
  const po1002 = await create(request, 'orders', {
    reference: 'PO-1002',
    customer: brasserieMartin,
  })
  const po1003 = await create(request, 'orders', { reference: 'PO-1003' })
  const oakTable = await create(request, 'order_lines', {
    product: 'Oak table',
    quantity: 2,
    unit_cost: 340,
    status: 'confirmed',
    purchase_order: po1001,
  })
  const ashChair = await create(request, 'order_lines', {
    product: 'Ash chair',
    quantity: 8,
    unit_cost: 45,
    status: 'cancelled',
    purchase_order: po1001,
  })
  const linenRunner = await create(request, 'order_lines', {
    product: 'Linen runner',
    quantity: 3,
    unit_cost: 12,
    status: 'confirmed',
    purchase_order: po1001,
  })
  await create(request, 'payments', { method: 'transfer', amount: 630, purchase_order: po1001 })
  return {
    ...{ atelierNord, brasserieMartin, urgent, litigation, invoice },
    ...{ po1001, po1002, po1003, oakTable, ashChair, linenRunner },
  }
}

/** The orders list for `params`, guarded to answer 200. */
const listOrders = async (
  request: APIRequestContext,
  params: Record<string, string>
): Promise<readonly DeskRecord[]> => {
  const response = await request.get('/api/tables/orders/records', { params })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { records: DeskRecord[] }).records
}

/** The order carrying `reference` in a list, which must hold it. */
const orderOf = (records: readonly DeskRecord[], reference: string): DeskRecord => {
  const record = records.find((candidate) => candidate.fields.reference === reference)
  expect(record, `order ${reference} is listed`).toBeDefined()
  return record as DeskRecord
}

/** The embedded value of `field` on `record`, which must carry an `_expanded` key for it. */
const expandedOf = (record: DeskRecord, field: string): unknown => {
  expect(record._expanded, `${String(record.fields.reference)} carries _expanded`).toBeDefined()
  expect(record._expanded).toHaveProperty(field)
  return record._expanded?.[field]
}

const asList = (value: unknown): readonly EmbeddedRecord[] => {
  expect(Array.isArray(value), 'a to-many expansion is a list').toBe(true)
  return value as readonly EmbeddedRecord[]
}

const idsOf = (value: unknown): readonly string[] =>
  (value as readonly (string | number)[]).map(String)

// The criterion helpers below are named `expect*` on purpose: `bun run progress`
// reads a test that calls no `expect…(` as asserting nothing, so a helper renamed
// `assert…` turns its caller into a false green the day it leaves `.fixme`.

/** 001 — a to-one link embeds its record, the key stays in `fields`, no link embeds `null`. */
const expectToOneEmbedded = async (request: APIRequestContext, ids: DeskIds): Promise<void> => {
  // Control: without `expand`, nothing is embedded (the block is opt-in).
  const plain = await listOrders(request, {})
  expect(orderOf(plain, 'PO-1001')._expanded).toBeUndefined()

  const records = await listOrders(request, { expand: 'customer' })
  const po1001 = orderOf(records, 'PO-1001')
  expect(String(po1001.fields.customer)).toBe(ids.atelierNord)
  expect(Object.keys(po1001._expanded ?? {})).toEqual(['customer'])
  const customer = expandedOf(po1001, 'customer') as EmbeddedRecord
  expect(customer.id).toBe(ids.atelierNord)
  expect(customer.fields.name).toBe('Atelier Nord')

  expect(expandedOf(orderOf(records, 'PO-1003'), 'customer')).toBeNull()
}

/** 002 — a many-to-many link embeds its records in the order `fields` lists them. */
const expectManyToManyEmbedded = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const records = await listOrders(request, { expand: 'tags' })
  const po1001 = orderOf(records, 'PO-1001')
  const tags = asList(expandedOf(po1001, 'tags'))
  expect(idsOf(po1001.fields.tags)).toEqual([ids.urgent, ids.litigation])
  expect(tags.map((tag) => tag.id)).toEqual(idsOf(po1001.fields.tags))
  expect(tags.map((tag) => tag.fields.name)).toEqual(['urgent', 'litigation'])

  expect(expandedOf(orderOf(records, 'PO-1003'), 'tags')).toEqual([])
}

/** 003 — a one-to-many link embeds the rows pointing back, their own links kept as keys. */
const expectOneToManyEmbedded = async (request: APIRequestContext, ids: DeskIds): Promise<void> => {
  const records = await listOrders(request, { expand: 'lines' })
  const po1001 = orderOf(records, 'PO-1001')
  const lines = asList(expandedOf(po1001, 'lines'))
  expect(lines.map((line) => line.id)).toEqual(idsOf(po1001.fields.lines))
  expect(lines.map((line) => line.fields.product)).toEqual(['Oak table', 'Linen runner'])
  // One level deep: the embedded line's link back to its order is a key, and
  // nothing is expanded inside it.
  for (const line of lines) {
    expect(String(line.fields.purchase_order)).toBe(ids.po1001)
    expect(line._expanded).toBeUndefined()
  }

  expect(expandedOf(orderOf(records, 'PO-1003'), 'lines')).toEqual([])
}

/** 004 — the single-record read embeds what the list read embeds. */
const expectSingleRecordEmbedsAsList = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const expand = 'customer,tags,lines'
  const listed = orderOf(await listOrders(request, { expand }), 'PO-1001')

  const response = await request.get(`/api/tables/orders/records/${ids.po1001}`, {
    params: { expand },
  })
  expect(response.status()).toBe(200)
  const single = (await response.json()) as DeskRecord

  expect(single._expanded).toBeDefined()
  expect(single._expanded).toEqual(listed._expanded)
  expect((single._expanded?.customer as EmbeddedRecord).fields.name).toBe('Atelier Nord')
}

/** 005 (member half) — an embedded record carries only the fields its own table lets her read. */
const expectMemberEmbedsOnlyReadableFields = async (request: APIRequestContext): Promise<void> => {
  const response = await request.get('/api/tables/orders/records', {
    params: { expand: 'customer,tags,lines' },
  })
  expect(response.status()).toBe(200)
  const body = await response.text()
  const po1001 = orderOf((JSON.parse(body) as { records: DeskRecord[] }).records, 'PO-1001')

  // to-one: the customer's email is admin-only on `customers`
  const customer = expandedOf(po1001, 'customer') as EmbeddedRecord
  expect(customer.fields).toEqual({ name: 'Atelier Nord', visibility: 'team' })

  // many-to-many: the tag's internal note is admin-only on `tags`
  const [urgent] = asList(expandedOf(po1001, 'tags'))
  expect(urgent?.fields.name).toBe('urgent')
  expect(urgent?.fields).not.toHaveProperty('internal_note')

  // one-to-many: the line's unit cost is admin-only on `order_lines`
  const lines = asList(expandedOf(po1001, 'lines'))
  expect(lines.length).toBeGreaterThan(0)
  for (const line of lines) {
    expect(line.fields.product).toBeDefined()
    expect(line.fields).not.toHaveProperty('unit_cost')
  }

  expect(body).not.toContain('contact@ateliernord.example')
  expect(body).not.toContain('deliver before Friday')
}

/** 005 (admin half) — the admin, who reads every field, gets them embedded. */
const expectAdminEmbedsEveryField = async (request: APIRequestContext): Promise<void> => {
  const po1001 = orderOf(await listOrders(request, { expand: 'customer,tags,lines' }), 'PO-1001')
  const customer = expandedOf(po1001, 'customer') as EmbeddedRecord
  expect(customer.fields.email).toBe('contact@ateliernord.example')
  const urgent = asList(expandedOf(po1001, 'tags')).find((tag) => tag.fields.name === 'urgent')
  expect(urgent?.fields.internal_note).toBe('deliver before Friday')
  const oak = asList(expandedOf(po1001, 'lines')).find(
    (line) => line.fields.product === 'Oak table'
  )
  expect(Number(oak?.fields.unit_cost)).toBe(340)
}

/** 006 (member half) — a related row her row rule hides is not embedded. */
const expectMemberEmbedsNoHiddenRow = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const response = await request.get('/api/tables/orders/records', {
    params: { expand: 'customer,tags,lines' },
  })
  expect(response.status()).toBe(200)
  const body = await response.text()
  const records = (JSON.parse(body) as { records: DeskRecord[] }).records

  // to-one: the hidden customer reads as `null`, exactly as no customer does
  const hiddenCustomer = expandedOf(orderOf(records, 'PO-1002'), 'customer')
  expect(hiddenCustomer).toBeNull()
  expect(hiddenCustomer).toEqual(expandedOf(orderOf(records, 'PO-1003'), 'customer'))

  // many-to-many and one-to-many: the hidden rows are left out of the lists
  const po1001 = orderOf(records, 'PO-1001')
  const tags = asList(expandedOf(po1001, 'tags'))
  expect(tags.map((tag) => tag.id)).toEqual([ids.urgent])
  expect(tags.map((tag) => tag.id)).toEqual(idsOf(po1001.fields.tags))
  const lines = asList(expandedOf(po1001, 'lines'))
  expect(lines.map((line) => line.id)).toEqual([ids.oakTable, ids.linenRunner])

  expect(body).not.toContain('Brasserie Martin')
  expect(body).not.toContain('litigation')
  expect(body).not.toContain('Ash chair')
}

/** 006 (admin half) — the admin reads every row, so every row is embedded. */
const expectAdminEmbedsEveryRow = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const records = await listOrders(request, { expand: 'customer,tags,lines' })
  const brasserie = expandedOf(orderOf(records, 'PO-1002'), 'customer') as EmbeddedRecord
  expect(brasserie.id).toBe(ids.brasserieMartin)
  expect(brasserie.fields.name).toBe('Brasserie Martin')
  const po1001 = orderOf(records, 'PO-1001')
  expect(asList(expandedOf(po1001, 'tags')).map((tag) => tag.id)).toEqual([
    ids.urgent,
    ids.litigation,
  ])
  expect(asList(expandedOf(po1001, 'lines')).map((line) => line.id)).toEqual([
    ids.oakTable,
    ids.ashChair,
    ids.linenRunner,
  ])
}

/** 007 (member half) — a link to a table she may not read answers as a name the table lacks. */
const expectMemberGetsNothingFromUnreadableTables = async (
  request: APIRequestContext
): Promise<void> => {
  const unreadable = await request.get('/api/tables/orders/records', {
    params: { expand: 'invoice,payments' },
  })
  const missing = await request.get('/api/tables/orders/records', {
    params: { expand: 'shipment' },
  })
  expect(unreadable.status()).toBe(200)
  expect(missing.status()).toBe(200)
  const unreadableBody = await unreadable.text()
  const records = (JSON.parse(unreadableBody) as { records: DeskRecord[] }).records
  for (const record of records) expect(record._expanded).toBeUndefined()
  expect(JSON.parse(unreadableBody)).toEqual(await missing.json())
  expect(unreadableBody).not.toContain('F-2026-0412')
  expect(unreadableBody).not.toContain('transfer')
}

/** 007 (admin half) — the admin reads both tables, so both links are embedded. */
const expectAdminEmbedsAdminOnlyTables = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const po1001 = orderOf(await listOrders(request, { expand: 'invoice,payments' }), 'PO-1001')
  const invoice = expandedOf(po1001, 'invoice') as EmbeddedRecord
  expect(invoice.id).toBe(ids.invoice)
  expect(invoice.fields.number).toBe('F-2026-0412')
  const payments = asList(expandedOf(po1001, 'payments'))
  expect(payments.map((payment) => payment.fields.method)).toEqual(['transfer'])
}

/** 008 (member half) — names the read cannot honour are left out, never refused. */
const expectMemberUnhonouredNamesLeftOut = async (request: APIRequestContext): Promise<void> => {
  // not a relationship · a dotted path · a parent field she may not read · no such field
  for (const expand of ['reference', 'customer.name', 'referrer', 'nope']) {
    const response = await request.get('/api/tables/orders/records', { params: { expand } })
    expect(response.status(), `expand=${expand}`).toBe(200)
    const body = await response.text()
    const records = (JSON.parse(body) as { records: DeskRecord[] }).records
    for (const record of records) expect(record._expanded, `expand=${expand}`).toBeUndefined()
    expect(body).not.toContain('Brasserie Martin')
  }

  // Beside a name it can honour, the others are dropped and the honoured one stays.
  const mixed = orderOf(
    await listOrders(request, { expand: 'customer,referrer,customer.name,nope' }),
    'PO-1001'
  )
  expect(Object.keys(mixed._expanded ?? {})).toEqual(['customer'])
}

/** 008 (admin half) — the admin may read the referrer, so it is embedded. */
const expectAdminEmbedsReferrer = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const po1001 = orderOf(await listOrders(request, { expand: 'referrer' }), 'PO-1001')
  const referrer = expandedOf(po1001, 'referrer') as EmbeddedRecord
  expect(referrer.id).toBe(ids.brasserieMartin)
  expect(referrer.fields.name).toBe('Brasserie Martin')
}

/** 009 — `fields` trims the record, not the expansion. */
const expectFieldsTrimsRecordNotExpansion = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const po1001 = orderOf(
    await listOrders(request, { fields: 'reference', expand: 'customer' }),
    'PO-1001'
  )
  expect(Object.keys(po1001.fields)).toEqual(['reference'])
  const customer = expandedOf(po1001, 'customer') as EmbeddedRecord
  expect(customer.id).toBe(ids.atelierNord)
  expect(customer.fields.name).toBe('Atelier Nord')
}

/** Seed `count` confirmed lines on one new order, straight into the table, and return its reference. */
const seedWideOrder = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<unknown>,
  count: number
): Promise<string> => {
  const reference = 'PO-2001'
  const orderId = await create(request, 'orders', { reference })
  const values = Array.from(
    { length: count },
    (_, index) => `('Oak plank ${index + 1}', 1, 9, 'confirmed', ${Number(orderId)})`
  ).join(', ')
  await executeQuery(
    `INSERT INTO order_lines (product, quantity, unit_cost, status, purchase_order) VALUES ${values}`
  )
  return reference
}

/** 010 — a to-many embedded list holds the first 100 linked records; `fields` keeps every id. */
const expectToManyListBounded = async (
  request: APIRequestContext,
  reference: string
): Promise<void> => {
  const wide = orderOf(await listOrders(request, { expand: 'lines', limit: '100' }), reference)
  const linkedIds = idsOf(wide.fields.lines)
  expect(linkedIds).toHaveLength(105)
  const embedded = asList(expandedOf(wide, 'lines'))
  expect(embedded).toHaveLength(100)
  expect(embedded.map((line) => line.id)).toEqual(linkedIds.slice(0, 100))
}

/** The statement count a response reports, the header guarded first so a missing seam fails. */
const statementsOf = (headers: Record<string, string>): number => {
  const raw = headers['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing: the statement counter is not reporting, so this proves nothing'
  ).toBeDefined()
  return Number(raw)
}

/**
 * 011 — the expanded read costs the same for 5 records as for 50.
 *
 * Seeds 50 orders as the signed-in admin, each with a team customer, two team
 * tags and two confirmed lines (written straight into the table), then reads
 * as a member, so every related table's row rule is judged.
 */
const expectExpandedReadCostFlat = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<unknown>,
  options: { readonly signInMember: () => Promise<void> }
): Promise<void> => {
  const customers = [
    await create(request, 'customers', { name: 'Atelier Nord', visibility: 'team' }),
    await create(request, 'customers', { name: 'Maison Vert', visibility: 'team' }),
  ]
  const tags = [
    await create(request, 'tags', { name: 'urgent', visibility: 'team' }),
    await create(request, 'tags', { name: 'gift-wrap', visibility: 'team' }),
  ]
  const orderIds: string[] = []
  for (let index = 1; index <= 50; index += 1) {
    orderIds.push(
      await create(request, 'orders', {
        reference: `PO-${3000 + index}`,
        customer: customers[index % 2],
        tags,
      })
    )
  }
  const lines = orderIds
    .flatMap((id) => [
      `('Oak table', 1, 340, 'confirmed', ${Number(id)})`,
      `('Linen runner', 2, 12, 'confirmed', ${Number(id)})`,
    ])
    .join(', ')
  await executeQuery(
    `INSERT INTO order_lines (product, quantity, unit_cost, status, purchase_order) VALUES ${lines}`
  )
  await options.signInMember()

  const read = async (limit: number) => {
    const response = await request.get('/api/tables/orders/records', {
      params: { expand: 'customer,tags,lines', limit: String(limit) },
    })
    expect(response.status()).toBe(200)
    return response
  }

  // The first read of a process pays a one-time warm-up; burn it.
  await read(1)

  const narrow = await read(5)
  const narrowCount = statementsOf(narrow.headers())
  const wide = await read(50)
  const wideCount = statementsOf(wide.headers())

  // Guard against a vacuous comparison: the wide page really embedded every row.
  const records = ((await wide.json()) as { records: DeskRecord[] }).records
  expect(records).toHaveLength(50)
  for (const record of records) {
    expect((expandedOf(record, 'customer') as EmbeddedRecord).fields.name).toBeDefined()
    expect(asList(expandedOf(record, 'tags'))).toHaveLength(2)
    expect(asList(expandedOf(record, 'lines'))).toHaveLength(2)
  }

  expect(
    wideCount,
    `a 50-record expanded page issued ${wideCount} statements against ${narrowCount} for 5 records: the expansion reads something per record`
  ).toBe(narrowCount)
}

/** 012 — a member's single-record read embeds `null` for a customer her row rule hides. */
const expectSingleRecordHidesHiddenCustomer = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  // Control: the readable customer of PO-1001 is embedded on the same road.
  const readable = await request.get(`/api/tables/orders/records/${ids.po1001}`, {
    params: { expand: 'customer' },
  })
  expect(readable.status()).toBe(200)
  const po1001 = (await readable.json()) as DeskRecord
  expect((expandedOf(po1001, 'customer') as EmbeddedRecord).fields.name).toBe('Atelier Nord')

  const response = await request.get(`/api/tables/orders/records/${ids.po1002}`, {
    params: { expand: 'customer' },
  })
  expect(response.status()).toBe(200)
  const body = await response.text()
  const po1002 = JSON.parse(body) as DeskRecord
  expect(String(po1002.fields.customer)).toBe(ids.brasserieMartin)
  expect(expandedOf(po1002, 'customer')).toBeNull()
  expect(body).not.toContain('Brasserie Martin')
  expect(body).not.toContain('achats@brasseriemartin.example')
}

/** 013 — with `fields` leaving the relationships out, the related row rules still decide. */
const expectFieldsTrimKeepsRowRules = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const expand = 'customer,tags,lines'
  const untrimmed = await listOrders(request, { expand })

  const response = await request.get('/api/tables/orders/records', {
    params: { fields: 'reference', expand },
  })
  expect(response.status()).toBe(200)
  const body = await response.text()
  const trimmed = (JSON.parse(body) as { records: DeskRecord[] }).records

  // The expansion is the one the untrimmed read gives, record by record.
  for (const reference of ['PO-1001', 'PO-1002', 'PO-1003']) {
    const record = orderOf(trimmed, reference)
    expect(Object.keys(record.fields)).toEqual(['reference'])
    expect(record._expanded).toEqual(orderOf(untrimmed, reference)._expanded)
  }

  // to-one: the hidden customer is null, the readable one embedded
  expect(expandedOf(orderOf(trimmed, 'PO-1002'), 'customer')).toBeNull()
  const atelier = expandedOf(orderOf(trimmed, 'PO-1001'), 'customer') as EmbeddedRecord
  expect(atelier.id).toBe(ids.atelierNord)

  // many-to-many and one-to-many: the hidden tag and the cancelled line are left out
  const po1001 = orderOf(trimmed, 'PO-1001')
  expect(asList(expandedOf(po1001, 'tags')).map((tag) => tag.id)).toEqual([ids.urgent])
  expect(asList(expandedOf(po1001, 'lines')).map((line) => line.id)).toEqual([
    ids.oakTable,
    ids.linenRunner,
  ])

  expect(body).not.toContain('Brasserie Martin')
  expect(body).not.toContain('litigation')
  expect(body).not.toContain('Ash chair')
}

/**
 * A catalogue anyone may browse: `products` and `collections` are read by every
 * visitor, a collection only while its row rule calls it public, and
 * `suppliers` only by signed-in accounts. Table ids 308..310.
 */
const OPEN_CATALOGUE = {
  name: 'open-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 308,
      name: 'collections',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq', value: 'public' } },
      },
    },
    {
      id: 309,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: READ_FOR_EVERYONE,
    },
    {
      id: 310,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'collection',
          type: 'relationship',
          relatedTable: 'collections',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'supplier',
          type: 'relationship',
          relatedTable: 'suppliers',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
} as const

/** Seed the catalogue as the signed-in admin: one public and one draft collection. */
const seedCatalogue = async (request: APIRequestContext): Promise<void> => {
  const summer = await create(request, 'collections', {
    title: 'Summer linen',
    visibility: 'public',
  })
  const winter = await create(request, 'collections', {
    title: 'Winter preview',
    visibility: 'draft',
  })
  const tisserand = await create(request, 'suppliers', {
    name: 'Tissage Moreau',
    email: 'ventes@tissagemoreau.example',
  })
  await create(request, 'products', {
    name: 'Linen shirt',
    collection: summer,
    supplier: tisserand,
  })
  await create(request, 'products', {
    name: 'Wool coat',
    collection: winter,
    supplier: tisserand,
  })
}

/** The products a visitor lists for `params`, guarded to answer 200. */
const listProducts = async (
  request: APIRequestContext,
  params: Record<string, string>
): Promise<{ readonly body: string; readonly records: readonly DeskRecord[] }> => {
  const response = await request.get('/api/tables/products/records', { params })
  expect(response.status()).toBe(200)
  const body = await response.text()
  return { body, records: (JSON.parse(body) as { records: DeskRecord[] }).records }
}

const productOf = (records: readonly DeskRecord[], name: string): DeskRecord => {
  const record = records.find((candidate) => candidate.fields.name === name)
  expect(record, `product ${name} is listed`).toBeDefined()
  return record as DeskRecord
}

/** 014 — a signed-out visitor embeds what a direct read lets her read, and nothing else. */
const expectVisitorEmbedsWhatSheMayRead = async (request: APIRequestContext): Promise<void> => {
  // Control: her direct read of the collections lists the public one only, and
  // she may not read the suppliers at all (a signed-out read of a signed-in table answers 401).
  const collections = await request.get('/api/tables/collections/records')
  expect(collections.status()).toBe(200)
  const listed = ((await collections.json()) as { records: DeskRecord[] }).records
  expect(listed.map((record) => record.fields.title)).toEqual(['Summer linen'])
  expect((await request.get('/api/tables/suppliers/records')).status()).toBe(401)

  const { body, records } = await listProducts(request, { expand: 'collection,supplier' })

  // the public collection is embedded, the draft one reads as null
  const shirt = productOf(records, 'Linen shirt')
  expect((expandedOf(shirt, 'collection') as EmbeddedRecord).fields.title).toBe('Summer linen')
  expect(expandedOf(productOf(records, 'Wool coat'), 'collection')).toBeNull()

  // the suppliers' table is closed to her, so `supplier` is left out of every record
  for (const record of records) expect(record._expanded).not.toHaveProperty('supplier')

  expect(body).not.toContain('Winter preview')
  expect(body).not.toContain('Tissage Moreau')
  expect(body).not.toContain('ventes@tissagemoreau.example')
}

/**
 * A client portal: `projects` is a scope table its member reads only where a
 * grant names the project. Timesheets point at one project, statements at
 * several. Table ids 311..313.
 */
const CLIENT_PORTAL = {
  name: 'client-portal',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'client' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 311,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'budget', type: 'decimal' },
      ],
      permissions: READ_FOR_EVERYONE,
      rowLevelPermissions: {
        read: {
          when: { field: 'id', operator: 'in', value: '$currentUser.assignments.projects' },
        },
      },
    },
    {
      id: 312,
      name: 'timesheets',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
      ],
      permissions: READ_FOR_EVERYONE,
    },
    {
      id: 313,
      name: 'statements',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'projects',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-many',
        },
      ],
      permissions: READ_FOR_EVERYONE,
    },
  ],
} as const

/** The portal's two projects, the client granted one of them. */
interface PortalIds {
  readonly harbour: string
  readonly quayside: string
}

/** Seed two projects, their timesheets and one statement, as the signed-in admin. */
const seedPortal = async (request: APIRequestContext): Promise<PortalIds> => {
  const harbour = await create(request, 'projects', { name: 'Harbour lighting', budget: 48_000 })
  const quayside = await create(request, 'projects', { name: 'Quayside paving', budget: 91_000 })
  await create(request, 'timesheets', { label: 'Week 14 — survey', project: harbour })
  await create(request, 'timesheets', { label: 'Week 14 — kerbs', project: quayside })
  await create(request, 'statements', { number: 'ST-2026-07', projects: [harbour, quayside] })
  return { harbour, quayside }
}

/** Grant `userId` the project `projectId`, as the signed-in admin. */
const grantProject = async (
  request: APIRequestContext,
  userId: string,
  projectId: string
): Promise<void> => {
  const minted = await request.post('/api/tables/user_access/records', {
    data: {
      fields: { user_id: userId, table_slug: 'projects', record_ids: [projectId], role: 'client' },
    },
  })
  expect(minted.status()).toBe(201)
}

/** 015 — a related scope table embeds only the rows a grant names her. */
const expectScopeGrantsDecideEmbeddedRows = async (
  request: APIRequestContext,
  ids: PortalIds
): Promise<void> => {
  // Control: her direct read of the projects lists the granted one only.
  const projects = await request.get('/api/tables/projects/records')
  expect(projects.status()).toBe(200)
  const listed = ((await projects.json()) as { records: DeskRecord[] }).records
  expect(listed.map((record) => record.id)).toEqual([ids.harbour])

  const timesheets = await request.get('/api/tables/timesheets/records', {
    params: { expand: 'project' },
  })
  expect(timesheets.status()).toBe(200)
  const timesheetsBody = await timesheets.text()
  const sheets = (JSON.parse(timesheetsBody) as { records: DeskRecord[] }).records
  const survey = sheets.find((record) => record.fields.label === 'Week 14 — survey')
  const kerbs = sheets.find((record) => record.fields.label === 'Week 14 — kerbs')
  expect(survey).toBeDefined()
  expect(kerbs).toBeDefined()
  expect((expandedOf(survey as DeskRecord, 'project') as EmbeddedRecord).id).toBe(ids.harbour)
  expect(expandedOf(kerbs as DeskRecord, 'project')).toBeNull()

  const statements = await request.get('/api/tables/statements/records', {
    params: { expand: 'projects' },
  })
  expect(statements.status()).toBe(200)
  const statementsBody = await statements.text()
  const [statement] = (JSON.parse(statementsBody) as { records: DeskRecord[] }).records
  expect(statement).toBeDefined()
  const embedded = asList(expandedOf(statement as DeskRecord, 'projects'))
  expect(embedded.map((project) => project.id)).toEqual([ids.harbour])

  for (const body of [timesheetsBody, statementsBody]) {
    expect(body).not.toContain('Quayside paving')
  }
}

/** 016 — a trashed parent read with its trash keeps its expansions under a `fields` trim. */
const expectTrashedParentKeepsExpansions = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  // GIVEN: PO-1001 and its invoice are both in the trash
  expect((await request.delete(`/api/tables/invoices/records/${ids.invoice}`)).status()).toBe(204)
  expect((await request.delete(`/api/tables/orders/records/${ids.po1001}`)).status()).toBe(204)

  const expand = 'customer,tags,invoice'
  // Control: without a field selection the trashed order embeds its live related
  // records, and never its trashed invoice.
  const full = orderOf(await listOrders(request, { includeDeleted: 'true', expand }), 'PO-1001')
  expect((expandedOf(full, 'customer') as EmbeddedRecord).id).toBe(ids.atelierNord)
  expect(asList(expandedOf(full, 'tags')).map((tag) => tag.id)).toEqual([
    ids.urgent,
    ids.litigation,
  ])
  expect(expandedOf(full, 'invoice')).toBeNull()

  // WHEN: the same read trims the order to its reference
  const trimmed = orderOf(
    await listOrders(request, { includeDeleted: 'true', fields: 'reference', expand }),
    'PO-1001'
  )
  expect(Object.keys(trimmed.fields)).toEqual(['reference'])
  expect(trimmed._expanded).toEqual(full._expanded)
}

/** 017 — `expand` naming more than 10 fields is refused with one fixed sentence. */
const expectTooManyExpandNamesRefused = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  const ten = [
    ...['customer', 'tags', 'lines', 'invoice', 'payments'],
    ...['referrer', 'reference', 'nope', 'customer.name', 'shipment'],
  ]
  const eleven = [...ten, 'carrier']
  const refusal = {
    success: false,
    message: 'Invalid expand: must name at most 10 fields.',
    code: 'VALIDATION_ERROR',
  }

  // Control: ten names, honoured or not, are read; a name repeated counts once.
  const accepted = orderOf(await listOrders(request, { expand: ten.join(',') }), 'PO-1001')
  expect(Object.keys(accepted._expanded ?? {}).toSorted()).toEqual(['customer', 'lines', 'tags'])
  const repeated = await listOrders(request, {
    expand: Array.from({ length: 11 }, () => 'customer').join(','),
  })
  expect(Object.keys(orderOf(repeated, 'PO-1001')._expanded ?? {})).toEqual(['customer'])

  const list = await request.get('/api/tables/orders/records', {
    params: { expand: eleven.join(',') },
  })
  expect(list.status()).toBe(400)
  expect(await list.json()).toEqual(refusal)

  const single = await request.get(`/api/tables/orders/records/${ids.po1001}`, {
    params: { expand: eleven.join(',') },
  })
  expect(single.status()).toBe(400)
  expect(await single.json()).toEqual(refusal)
}

/** Seed 11 orders of 100 confirmed lines each, all linking one customer; return their references. */
const seedCrowdedPage = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<readonly string[]> => {
  const customer = await create(request, 'customers', { name: 'Atelier Nord', visibility: 'team' })
  const references = Array.from({ length: 11 }, (_, index) => `PO-${4001 + index}`)
  const orderIds: string[] = []
  for (const reference of references) {
    orderIds.push(await create(request, 'orders', { reference, customer }))
  }
  const values = orderIds
    .flatMap((id) =>
      Array.from(
        { length: 100 },
        (_, index) => `('Walnut board ${index + 1}', 1, 18, 'confirmed', ${Number(id)})`
      )
    )
    .join(', ')
  await executeQuery(
    `INSERT INTO order_lines (product, quantity, unit_cost, status, purchase_order) VALUES ${values}`
  )
  return references
}

/** 018 — one related table embeds at most 1,000 records into one read, cut in page order. */
const expectRelatedTableBudgetHolds = async (
  request: APIRequestContext,
  references: readonly string[]
): Promise<void> => {
  const records = await listOrders(request, {
    expand: 'customer,lines',
    sort: 'reference:asc',
    limit: '100',
  })
  expect(records.map((record) => record.fields.reference)).toEqual(references)

  // The first ten orders fill the 1,000 lines the read embeds from order_lines.
  for (const reference of references.slice(0, 10)) {
    const order = orderOf(records, reference)
    const linked = idsOf(order.fields.lines)
    expect(linked).toHaveLength(100)
    expect(asList(expandedOf(order, 'lines')).map((line) => line.id)).toEqual(linked)
  }

  // The eleventh keeps every id in fields, and its list is cut to nothing.
  const last = orderOf(records, references[10] as string)
  expect(idsOf(last.fields.lines)).toHaveLength(100)
  expect(asList(expandedOf(last, 'lines'))).toEqual([])

  // A to-one link is never cut by the budget: every order embeds its customer.
  for (const record of records) {
    expect((expandedOf(record, 'customer') as EmbeddedRecord).fields.name).toBe('Atelier Nord')
  }
}

/**
 * A repair shop: a job links the parts fitted on it and the parts set aside as
 * its spares, two links to many into one table. It is read by its admin, so no
 * row rule is involved. Table ids 314..315. Each link names the part's column
 * pointing back with `reciprocalField`: with two such columns on `parts` the
 * read cannot infer which one a link reads through.
 */
const REPAIR_SHOP = {
  name: 'repair-shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 314,
      name: 'jobs',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'fitted',
          type: 'relationship',
          relatedTable: 'parts',
          relationType: 'one-to-many',
          reciprocalField: 'fitted_job',
        },
        {
          id: 3,
          name: 'spares',
          type: 'relationship',
          relatedTable: 'parts',
          relationType: 'one-to-many',
          reciprocalField: 'spare_job',
        },
      ],
      permissions: READ_FOR_EVERYONE,
    },
    {
      id: 315,
      name: 'parts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'fitted_job',
          type: 'relationship',
          relatedTable: 'jobs',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'spare_job',
          type: 'relationship',
          relatedTable: 'jobs',
          relationType: 'many-to-one',
        },
      ],
      permissions: READ_FOR_EVERYONE,
    },
  ],
} as const

/**
 * Seed seven jobs and 1,150 parts, straight into the table, and return the
 * jobs' references in page order.
 *
 * JOB-101 sets aside 50 brake pads (later fitted on JOB-107) and has 100 parts
 * fitted; JOB-102 to JOB-106 each have 100 spares and 100 fitted parts of their
 * own; JOB-107 has no spare and, as fitted parts, the brake pads alone.
 */
const seedRepairShop = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<readonly string[]> => {
  const references = Array.from({ length: 7 }, (_, index) => `JOB-${101 + index}`)
  const jobs: number[] = []
  for (const reference of references) {
    jobs.push(Number(await create(request, 'jobs', { reference })))
  }
  const batch = (
    count: number,
    label: string,
    fittedJob: number | undefined,
    spareJob: number | undefined
  ): readonly string[] =>
    Array.from(
      { length: count },
      (_, index) => `('${label} ${index + 1}', ${fittedJob ?? 'NULL'}, ${spareJob ?? 'NULL'})`
    )
  const rows = [
    ...batch(50, 'Brake pad', jobs[6], jobs[0]),
    ...jobs
      .slice(0, 6)
      .flatMap((job, index) => [
        ...(index === 0 ? [] : batch(100, `Spare belt ${index}`, undefined, job)),
        ...batch(100, `Fitted bearing ${index}`, job, undefined),
      ]),
  ]
  expect(rows).toHaveLength(1150)
  await executeQuery(`INSERT INTO parts (name, fitted_job, spare_job) VALUES ${rows.join(', ')}`)
  return references
}

/** The ids a record embeds under `field`, in the order of its list. */
const embeddedIds = (record: DeskRecord, field: string): readonly string[] =>
  asList(expandedOf(record, field)).map((part) => String(part.id))

/** 019 — two links to many into one table share its allowance, in `expand`'s order. */
const expectSharedAllowanceFollowsExpandOrder = async (
  request: APIRequestContext,
  references: readonly string[]
): Promise<void> => {
  const readJobs = async (expand: string): Promise<readonly DeskRecord[]> => {
    const response = await request.get('/api/tables/jobs/records', {
      params: { expand, sort: 'reference:asc', limit: '100' },
    })
    expect(response.status()).toBe(200)
    const records = ((await response.json()) as { records: DeskRecord[] }).records
    expect(records.map((record) => record.fields.reference)).toEqual(references)
    return records
  }
  const [first, , , , , sixth, last] = references as readonly string[]

  const sparesFirst = await readJobs('spares,fitted')

  // The first five jobs fit in the allowance (950 parts): every list is whole.
  for (const reference of references.slice(0, 5)) {
    const job = orderOf(sparesFirst, reference)
    for (const field of ['spares', 'fitted']) {
      expect(embeddedIds(job, field), `${reference} ${field}`).toEqual(idsOf(job.fields[field]))
    }
  }

  // The sixth job runs out on the name `expand` gives first: 50 of its 100
  // spares, in the order fields lists them, and none of its fitted parts.
  const sixthJob = orderOf(sparesFirst, sixth as string)
  expect(idsOf(sixthJob.fields.spares)).toHaveLength(100)
  expect(idsOf(sixthJob.fields.fitted)).toHaveLength(100)
  expect(embeddedIds(sixthJob, 'spares')).toEqual(idsOf(sixthJob.fields.spares).slice(0, 50))
  expect(embeddedIds(sixthJob, 'fitted')).toEqual([])

  // The last job's fitted parts are the first job's spares, embedded already:
  // they cost nothing, so all 50 are embedded though the allowance is spent.
  const brakePads = idsOf(orderOf(sparesFirst, first as string).fields.spares)
  expect(brakePads).toHaveLength(50)
  const lastJob = orderOf(sparesFirst, last as string)
  expect(idsOf(lastJob.fields.fitted).toSorted()).toEqual(brakePads.toSorted())
  expect(embeddedIds(lastJob, 'fitted')).toEqual(idsOf(lastJob.fields.fitted))
  expect(embeddedIds(lastJob, 'spares')).toEqual([])

  // WHEN the two names are swapped, the sixth job runs out on fitted instead.
  const fittedFirst = await readJobs('fitted,spares')
  const swapped = orderOf(fittedFirst, sixth as string)
  expect(embeddedIds(swapped, 'fitted')).toEqual(idsOf(swapped.fields.fitted).slice(0, 50))
  expect(embeddedIds(swapped, 'spares')).toEqual([])
  const lastSwapped = orderOf(fittedFirst, last as string)
  expect(embeddedIds(lastSwapped, 'fitted')).toEqual(idsOf(lastSwapped.fields.fitted))
}

/** Eleven distinct names, one more than `expand` may carry. */
const ELEVEN_EXPAND_NAMES = [
  ...['customer', 'tags', 'lines', 'invoice', 'payments', 'referrer'],
  ...['reference', 'nope', 'customer.name', 'shipment', 'carrier'],
].join(',')

/** 020 (member half) — a table she may not read refuses her the same way, whatever `expand` holds. */
const expectMemberTableRefusalIgnoresExpandCount = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  // Control: on a table she reads, the same eleven names are refused for their count.
  const counted = await request.get('/api/tables/orders/records', {
    params: { expand: ELEVEN_EXPAND_NAMES },
  })
  expect(counted.status()).toBe(400)

  for (const path of [
    '/api/tables/invoices/records',
    `/api/tables/invoices/records/${ids.invoice}`,
  ]) {
    const withOne = await request.get(path, { params: { expand: 'customer' } })
    const withEleven = await request.get(path, { params: { expand: ELEVEN_EXPAND_NAMES } })
    expect(withOne.status(), path).toBe(404)
    expect(withEleven.status(), path).toBe(404)
    expect(await withEleven.json(), path).toEqual(await withOne.json())
  }
}

/** 020 (visitor half) — a signed-out read of a signed-in table answers 401, whatever `expand` holds. */
const expectVisitorRefusalIgnoresExpandCount = async (
  request: APIRequestContext,
  ids: DeskIds
): Promise<void> => {
  for (const path of ['/api/tables/orders/records', `/api/tables/orders/records/${ids.po1001}`]) {
    const withOne = await request.get(path, { params: { expand: 'customer' } })
    const withEleven = await request.get(path, { params: { expand: ELEVEN_EXPAND_NAMES } })
    expect(withOne.status(), path).toBe(401)
    expect(withEleven.status(), path).toBe(401)
    expect(await withEleven.json(), path).toEqual(await withOne.json())
  }
}

test.describe('US-RECORDS-API-FILTERING-SORTING-EXPAND: Related rows nested in one read', () => {
  // ==========================================================================
  // @spec tests — one per acceptance criterion
  // ==========================================================================

  test(
    'API-TABLES-RECORDS-EXPAND-001: a to-one relationship named in expand embeds the linked record under _expanded, the stored key unchanged, and null for a record that links none',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an order desk whose PO-1001 links Atelier Nord and PO-1003 links no customer
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: a member lists the orders with expand=customer
      // THEN: each order embeds its customer record, or null, and the key stays in fields
      await expectToOneEmbedded(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-002: a many-to-many relationship named in expand embeds the linked records in the order fields lists their ids, and an empty list for a record that links none',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: PO-1001 tagged urgent then litigation, PO-1003 tagged nothing
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      // WHEN: the admin, who reads every tag, lists the orders with expand=tags
      // THEN: PO-1001 embeds both tags in the order of its ids, PO-1003 an empty list
      await expectManyToManyEmbedded(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-003: a one-to-many relationship named in expand embeds the records pointing back, each keeping its own links as keys with nothing expanded inside it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: PO-1001 has two confirmed lines (and one cancelled), PO-1003 none
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: a member lists the orders with expand=lines
      // THEN: PO-1001 embeds its lines, each pointing back by key, one level deep
      await expectOneToManyEmbedded(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-004: the single-record read embeds the same related records as the list read for the same expand',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the order desk, read by a member
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: she reads PO-1001 alone and in the list, both with expand=customer,tags,lines
      // THEN: the two answers embed the same records
      await expectSingleRecordEmbedsAsList(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-005: an embedded record carries only the fields the caller may read on its own table, for a to-one, a many-to-many and a one-to-many link, while an admin gets every field',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: email, internal_note and unit_cost are admin-only on their own tables
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      await seedDesk(request)

      // WHEN: the admin lists the orders with every to-one and to-many expansion
      // THEN: the embedded customer, tag and lines carry the admin-only fields
      await expectAdminEmbedsEveryField(request)

      // WHEN: a member lists the same orders with the same expansions
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // THEN: each embedded record lacks the field its own table keeps from her
      await expectMemberEmbedsOnlyReadableFields(request)
    }
  )

  test(
    "API-TABLES-RECORDS-EXPAND-006: a related row the caller's row rule on its own table hides is not embedded, a to-one link reading as null like no link and a to-many list leaving it out, while an admin gets it",
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: Brasserie Martin is a key account, litigation an internal tag and the
      // ash chair a cancelled line: each hidden from a member by its own table's row rule
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      // WHEN: the admin lists the orders with expand=customer,tags,lines
      // THEN: every related row is embedded (the control that the rows are linked)
      await expectAdminEmbedsEveryRow(request, ids)

      // WHEN: a member lists the same orders
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // THEN: the hidden customer reads as null and the hidden tag and line are left out
      await expectMemberEmbedsNoHiddenRow(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-007: a relationship to a table the caller may not read is left out of _expanded, answering exactly as a name the table does not have, while an admin gets it embedded',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: invoices and payments are read by admins only; PO-1001 links one of each
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      // WHEN: the admin lists the orders with expand=invoice,payments
      // THEN: the invoice and the payment are embedded
      await expectAdminEmbedsAdminOnlyTables(request, ids)

      // WHEN: a member asks for the same expansions, and for a field the table lacks
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // THEN: both answers are 200, carry no _expanded, and are the same answer
      await expectMemberGetsNothingFromUnreadableTables(request)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-008: a name that is not a relationship, a dotted path or a relationship the caller may not read is left out without failing the read, and no _expanded is sent when nothing is left',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: orders.referrer is admin-only on the orders table itself
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      // WHEN: the admin lists the orders with expand=referrer
      // THEN: the referrer is embedded (the control that the link is there)
      await expectAdminEmbedsReferrer(request, ids)

      // WHEN: a member names a text field, a dotted path, the referrer, or no field
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // THEN: every read answers 200 without _expanded; beside customer, only customer stays
      await expectMemberUnhonouredNamesLeftOut(request)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-009: a fields selection trims the record and not the expansion, a relationship left out of fields still being embedded',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the order desk, read by a member
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: she lists the orders with fields=reference&expand=customer
      // THEN: fields holds the reference alone and the customer is still embedded
      await expectFieldsTrimsRecordNotExpansion(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-010: a to-many embedded list holds at most the first 100 linked records, while fields still lists every linked id',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an order with 105 confirmed lines
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const reference = await seedWideOrder(request, executeQuery, 105)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: a member lists the orders with expand=lines
      // THEN: fields lists 105 ids and _expanded embeds the first 100 of them
      await expectToManyListBounded(request, reference)
    }
  )

  eachDialect('Expanded read cost', (dialect) => {
    test(
      'API-TABLES-RECORDS-EXPAND-011: on both database engines, a page of 50 records with three expansions costs the same statements as a page of 5',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedAdmin,
        signOut,
        createAuthenticatedUser,
      }) => {
        // GIVEN: 50 orders, each with a customer, two tags and two lines, served by a
        // process that reports its per-request statement count
        await startServerWithSchema(ORDER_DESK, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          mode: 'spawn',
        })
        await createAuthenticatedAdmin(ADMIN)

        // WHEN: a member reads a page of 5 and a page of 50 with expand=customer,tags,lines
        // THEN: both pages cost the same statements, the 50 records each fully embedded
        await expectExpandedReadCostFlat(request, executeQuery, {
          signInMember: async () => {
            await signOut()
            await createAuthenticatedUser(MEMBER)
          },
        })
      }
    )
  })

  test(
    "API-TABLES-RECORDS-EXPAND-012: a member's single-record read embeds null for a to-one related row her row rule hides, as the list read does",
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: PO-1002 links Brasserie Martin, a key account a member's row rule hides
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: she reads PO-1001 and then PO-1002 alone with expand=customer
      // THEN: PO-1001 embeds Atelier Nord, PO-1002 keeps its key in fields and embeds null
      await expectSingleRecordHidesHiddenCustomer(request, ids)
    }
  )

  test(
    "API-TABLES-RECORDS-EXPAND-013: with a fields selection that leaves the relationships out, the embedded rows follow each related table's row rule exactly as without the selection",
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a hidden customer, a hidden tag and a cancelled line, each linked from an order
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: a member lists the orders with fields=reference&expand=customer,tags,lines
      // THEN: each order's _expanded equals the untrimmed read's, hidden rows still left out
      await expectFieldsTrimKeepsRowRules(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-014: a signed-out visitor reading a public table embeds the related rows a direct read lets her read, null for a row its rule hides, and leaves out a relationship to a table only signed-in accounts read',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: a public catalogue whose draft collection and suppliers are closed to visitors
      await startServerWithSchema(OPEN_CATALOGUE)
      await createAuthenticatedAdmin(ADMIN)
      await seedCatalogue(request)
      await signOut()

      // WHEN: a signed-out visitor lists the products with expand=collection,supplier
      // THEN: the public collection is embedded, the draft one is null, no supplier is embedded
      await expectVisitorEmbedsWhatSheMayRead(request)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-015: a relationship into a scope table embeds only the rows a grant names the caller, a to-one link to another row reading as null and a to-many list leaving it out',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      signIn,
      createAuthenticatedUser,
    }) => {
      // GIVEN: two projects, the client member granted Harbour lighting only
      await startServerWithSchema(CLIENT_PORTAL)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedPortal(request)
      await signOut()
      const { user } = await createAuthenticatedUser(MEMBER)
      await signOut()
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await grantProject(request, user.id, ids.harbour)
      await signOut()
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: she lists the timesheets with expand=project and the statements with expand=projects
      // THEN: only Harbour lighting is embedded; the other timesheet's project is null
      await expectScopeGrantsDecideEmbeddedRows(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-016: a soft-deleted record read with includeDeleted and a fields selection that leaves its relationships out embeds the same related records as without the selection, a trashed related record never being embedded',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: the order desk, read by its admin
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      // WHEN: PO-1001 and its invoice are trashed, and the orders are listed with
      // includeDeleted=true, with and without fields=reference
      // THEN: both reads embed PO-1001's customer and tags, and null for its trashed invoice
      await expectTrashedParentKeepsExpansions(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-017: an expand naming more than 10 distinct fields is refused with 400 and one fixed sentence on the list and the single-record read, while 10 names are read',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the order desk, read by a member
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: she names ten fields, one field eleven times, then eleven distinct fields
      // THEN: the first two are read; the third is refused with the same 400 on both roads
      await expectTooManyExpandNamesRefused(request, ids)
    }
  )

  test(
    'API-TABLES-RECORDS-EXPAND-018: one related table embeds at most 1,000 records into one read, the to-many lists past that cut in page order while fields keeps every id, and a to-one link is never cut',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: 11 orders of 100 lines each, 1,100 lines in all, every order linking one customer
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const references = await seedCrowdedPage(request, executeQuery)

      // WHEN: the admin lists them sorted by reference with expand=customer,lines
      // THEN: the first ten embed their 100 lines, the eleventh none, and all eleven their customer
      await expectRelatedTableBudgetHolds(request, references)
    }
  )

  test(
    "API-TABLES-RECORDS-EXPAND-019: two links to many into one related table share its 1,000-record allowance in expand's order, a list cut where the allowance ends, and a related record already embedded costs nothing more",
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: seven jobs linking 1,150 parts through `fitted` and `spares`, the
      // first job's 50 spares being the last job's fitted parts
      await startServerWithSchema(REPAIR_SHOP)
      await createAuthenticatedAdmin(ADMIN)
      const references = await seedRepairShop(request, executeQuery)

      // WHEN: the admin lists the jobs with expand=spares,fitted, then expand=fitted,spares
      // THEN: the sixth job is cut at 50 on the name given first and gets none of the
      // other, and the last job embeds its 50 fitted parts, already counted, in both reads
      await expectSharedAllowanceFollowsExpandOrder(request, references)
    }
  )

  test(
    "API-TABLES-RECORDS-EXPAND-020: a caller who may not read the table gets the same answer with 11 expand names as with one, on the list and the single-record read, the refusal of too many names never coming before the table's own",
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the order desk; invoices are read by admins only, orders by signed-in accounts
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)
      await signOut()
      await createAuthenticatedUser(MEMBER)

      // WHEN: a member reads the invoices with one expand name, then with eleven
      // THEN: both answers are the same 404, while eleven names on orders get the 400
      await expectMemberTableRefusalIgnoresExpandCount(request, ids)

      // WHEN: a signed-out visitor reads the orders with one expand name, then with eleven
      // THEN: both answers are the same 401
      await signOut()
      await expectVisitorRefusalIgnoresExpandCount(request, ids)
    }
  )

  // ==========================================================================
  // @regression test — the file's one workflow
  // ==========================================================================

  test(
    'API-TABLES-RECORDS-EXPAND-REGRESSION: an order desk reads its orders with their customers, tags and lines in one request, each under its own table rules',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      signOut,
      signIn,
      createAuthenticatedUser,
    }) => {
      // GIVEN: one order desk, seeded once by its admin, then read by a member
      await startServerWithSchema(ORDER_DESK)
      await createAuthenticatedAdmin(ADMIN)
      const ids = await seedDesk(request)

      await test.step('API-TABLES-RECORDS-EXPAND-002: a many-to-many relationship named in expand embeds the linked records in the order fields lists their ids, and an empty list for a record that links none', async () => {
        await expectManyToManyEmbedded(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-005: an embedded record carries only the fields the caller may read on its own table, for a to-one, a many-to-many and a one-to-many link, while an admin gets every field', async () => {
        await expectAdminEmbedsEveryField(request)
        await signOut()
        await createAuthenticatedUser(MEMBER)
        await expectMemberEmbedsOnlyReadableFields(request)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-001: a to-one relationship named in expand embeds the linked record under _expanded, the stored key unchanged, and null for a record that links none', async () => {
        await expectToOneEmbedded(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-003: a one-to-many relationship named in expand embeds the records pointing back, each keeping its own links as keys with nothing expanded inside it', async () => {
        await expectOneToManyEmbedded(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-004: the single-record read embeds the same related records as the list read for the same expand', async () => {
        await expectSingleRecordEmbedsAsList(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-009: a fields selection trims the record and not the expansion, a relationship left out of fields still being embedded', async () => {
        await expectFieldsTrimsRecordNotExpansion(request, ids)
      })

      await test.step("API-TABLES-RECORDS-EXPAND-006: a related row the caller's row rule on its own table hides is not embedded, a to-one link reading as null like no link and a to-many list leaving it out, while an admin gets it", async () => {
        await expectMemberEmbedsNoHiddenRow(request, ids)
        await signOut()
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectAdminEmbedsEveryRow(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-007: a relationship to a table the caller may not read is left out of _expanded, answering exactly as a name the table does not have, while an admin gets it embedded', async () => {
        await expectAdminEmbedsAdminOnlyTables(request, ids)
        await signOut()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await expectMemberGetsNothingFromUnreadableTables(request)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-008: a name that is not a relationship, a dotted path or a relationship the caller may not read is left out without failing the read, and no _expanded is sent when nothing is left', async () => {
        await expectMemberUnhonouredNamesLeftOut(request)
        await signOut()
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectAdminEmbedsReferrer(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-010: a to-many embedded list holds at most the first 100 linked records, while fields still lists every linked id', async () => {
        const reference = await seedWideOrder(request, executeQuery, 105)
        await signOut()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await expectToManyListBounded(request, reference)
      })

      await test.step("API-TABLES-RECORDS-EXPAND-012: a member's single-record read embeds null for a to-one related row her row rule hides, as the list read does", async () => {
        await expectSingleRecordHidesHiddenCustomer(request, ids)
      })

      await test.step("API-TABLES-RECORDS-EXPAND-013: with a fields selection that leaves the relationships out, the embedded rows follow each related table's row rule exactly as without the selection", async () => {
        await expectFieldsTrimKeepsRowRules(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-017: an expand naming more than 10 distinct fields is refused with 400 and one fixed sentence on the list and the single-record read, while 10 names are read', async () => {
        await expectTooManyExpandNamesRefused(request, ids)
      })

      await test.step("API-TABLES-RECORDS-EXPAND-020: a caller who may not read the table gets the same answer with 11 expand names as with one, on the list and the single-record read, the refusal of too many names never coming before the table's own", async () => {
        await expectMemberTableRefusalIgnoresExpandCount(request, ids)
        await signOut()
        await expectVisitorRefusalIgnoresExpandCount(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-016: a soft-deleted record read with includeDeleted and a fields selection that leaves its relationships out embeds the same related records as without the selection, a trashed related record never being embedded', async () => {
        // Signed out by the step above.
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await expectTrashedParentKeepsExpansions(request, ids)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-018: one related table embeds at most 1,000 records into one read, the to-many lists past that cut in page order while fields keeps every id, and a to-one link is never cut', async () => {
        // A fresh desk: the criterion reads a page holding only the crowded orders.
        await startServerWithSchema(ORDER_DESK, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const references = await seedCrowdedPage(request, executeQuery)
        await expectRelatedTableBudgetHolds(request, references)
      })

      await test.step("API-TABLES-RECORDS-EXPAND-019: two links to many into one related table share its 1,000-record allowance in expand's order, a list cut where the allowance ends, and a related record already embedded costs nothing more", async () => {
        // A repair shop of its own: two links to many into one parts table.
        await startServerWithSchema(REPAIR_SHOP, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const references = await seedRepairShop(request, executeQuery)
        await expectSharedAllowanceFollowsExpandOrder(request, references)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-011: on both database engines, a page of 50 records with three expansions costs the same statements as a page of 5', async () => {
        // A boot of its own: the statement counter is read only from a spawned
        // process started with it on, on a fresh database.
        await startServerWithSchema(ORDER_DESK, {
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          mode: 'spawn',
          freshDatabase: true,
        })
        await createAuthenticatedAdmin(ADMIN)
        await expectExpandedReadCostFlat(request, executeQuery, {
          signInMember: async () => {
            await signOut()
            await createAuthenticatedUser(MEMBER)
          },
        })
      })

      await test.step('API-TABLES-RECORDS-EXPAND-014: a signed-out visitor reading a public table embeds the related rows a direct read lets her read, null for a row its rule hides, and leaves out a relationship to a table only signed-in accounts read', async () => {
        await startServerWithSchema(OPEN_CATALOGUE, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await seedCatalogue(request)
        await signOut()
        await expectVisitorEmbedsWhatSheMayRead(request)
      })

      await test.step('API-TABLES-RECORDS-EXPAND-015: a relationship into a scope table embeds only the rows a grant names the caller, a to-one link to another row reading as null and a to-many list leaving it out', async () => {
        await startServerWithSchema(CLIENT_PORTAL, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const portal = await seedPortal(request)
        await signOut()
        const { user } = await createAuthenticatedUser(MEMBER)
        await signOut()
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await grantProject(request, user.id, portal.harbour)
        await signOut()
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await expectScopeGrantsDecideEmbeddedRows(request, portal)
      })
    }
  )
})
