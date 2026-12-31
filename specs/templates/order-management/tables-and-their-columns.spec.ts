/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  MIA,
  ROSA,
  THEO,
  SEEDED_TABLES,
  apiAs,
  linkedId,
  listRecords,
  recordBy,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: tables and their columns (area DAT)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-002)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, DAT-01 to DAT-06
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-010 — DAT-01 */
async function expectFourKeyedTables(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  for (const [table, count] of SEEDED_TABLES) {
    const records = await listRecords(rosa, table)
    expect(records, table).toHaveLength(count)
    // Each record answers to a key of its own
    expect(new Set(records.map((r) => String(r.id))).size, table).toBe(count)
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-011 — DAT-02 */
async function expectOrdersLinkedToCustomers(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  expect(linkedId(order.fields['customer'])).toBe(String(studio.id))
  // The customer counts the orders that point at it
  const its = (await listRecords(rosa, 'orders')).filter(
    (o) => linkedId(o.fields['customer']) === String(studio.id)
  )
  expect(its.length).toBeGreaterThan(0)
  expect(Number(studio.fields['order_count'])).toBe(its.length)
  // A refund request names the order it is about
  const refund = (await listRecords(rosa, 'refunds'))[0]
  expect(refund?.fields['for_order']).toBeTruthy()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-012 — DAT-03 */
async function expectColumnsOfTheirKind(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  expect(Number(order.fields['total'])).toBe(1290)
  expect(order.fields['status']).toBe('Shipped')
  expect(Number.isNaN(Date.parse(String(order.fields['placed_at'])))).toBe(false)
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])
  expect(studio.fields['plan']).toBe('Studio')
  expect(Number(studio.fields['monthly_revenue'])).toBe(1480)
  expect(String(studio.fields['notes'])).toContain('prefers delivery on Mondays')
  const settings = (await listRecords(rosa, 'settings'))[0]
  expect(Number(settings?.fields['refund_threshold'])).toBe(200)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-126 — DAT-03 */
async function expectPlacedDateStamped(page: Page, url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const birchline = await recordBy(rosa, 'customers', ['name', 'Birchline Interiors'])
  const stamp = Date.now().toString(36).toUpperCase()
  const fromSheet = `AP-S${stamp}`
  const fromApi = `AP-A${stamp}`
  /** The order's placing date, once the stamp has run: a real instant close to now. */
  const placedOf = async (reference: string): Promise<string> => {
    let placed = ''
    await expect
      .poll(
        async () => {
          const order = (await listRecords(rosa, 'orders')).find(
            (o) => o.fields['reference'] === reference
          )
          placed = String(order?.fields['placed_at'] ?? '')
          return placed !== '' && !Number.isNaN(Date.parse(placed))
        },
        { timeout: 20_000 }
      )
      .toBe(true)
    return placed
  }
  const started = Date.now()
  try {
    // Mia files an order from New order on the orders page, the Placed date left empty
    await signIn(page, url, MIA)
    await page.goto(`${url}/orders`)
    await page.getByRole('button', { name: 'New order' }).click()
    const drawer = page.getByRole('dialog').last()
    await drawer.locator('[name="reference"]').fill(fromSheet)
    const customer = drawer.getByRole('combobox', { name: /^Customer/ })
    await customer.click()
    await customer.fill('Birchline')
    await page.getByRole('option', { name: 'Birchline Interiors' }).click()
    await drawer.locator('[name="total"]').fill('640')
    await drawer.getByRole('button', { name: 'Save', exact: true }).click()
    // It keeps the moment it was saved, a real date and time, never the text $now
    const placed = await placedOf(fromSheet)
    expect(placed).not.toContain('$now')
    expect(Math.abs(Date.parse(placed) - started)).toBeLessThan(5 * 60_000)
    // and the grid shows a date in its Placed column, not the text either
    await page.goto(`${url}/orders`)
    await page.getByRole('searchbox', { name: 'Search orders' }).fill(fromSheet)
    const row = page.getByRole('row').filter({ hasText: fromSheet })
    await expect(row.locator('td[data-field="placed_at"]')).not.toHaveText(/\$now|^\s*$/)

    // The same order sent through the API with no placing date is stamped too
    const sent = await (
      await apiAs(url, MIA)
    ).post('/api/tables/orders/records', {
      data: { fields: { reference: fromApi, customer: birchline.id, total: 210, status: 'Paid' } },
    })
    expect(sent.status(), await sent.text()).toBe(201)
    const placedByApi = await placedOf(fromApi)
    expect(Math.abs(Date.parse(placedByApi) - started)).toBeLessThan(5 * 60_000)
  } finally {
    for (const order of (await listRecords(rosa, 'orders')).filter((o) =>
      [fromSheet, fromApi].includes(String(o.fields['reference']))
    )) {
      await rosa.delete(`/api/tables/orders/records/${order.id}`)
    }
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-013 — DAT-04 */
async function expectOrderReferenceUnique(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const ap1042 = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  const order = (reference: string) => ({
    reference,
    customer: linkedId(ap1042.fields['customer']),
    total: 120,
    status: 'Paid',
    placed_at: new Date().toISOString(),
  })
  try {
    // An order under a fresh reference is added
    const fresh = await rosa.post('/api/tables/orders/records', {
      data: { fields: order('AP-9901') },
    })
    expect(fresh.status(), await fresh.text()).toBe(201)
    // The same order under AP-1042 is refused, and AP-1042 stays alone
    const taken = await rosa.post('/api/tables/orders/records', {
      data: { fields: order('AP-1042') },
    })
    expect(taken.status()).toBeGreaterThanOrEqual(400)
    expect(taken.status()).toBeLessThan(500)
    expect(
      (await listRecords(rosa, 'orders')).filter((r) => r.fields['reference'] === 'AP-1042')
    ).toHaveLength(1)
  } finally {
    for (const added of (await listRecords(rosa, 'orders')).filter(
      (r) => r.fields['reference'] === 'AP-9901'
    )) {
      await rosa.delete(`/api/tables/orders/records/${added.id}`)
    }
  }
}

/**
 * The delivery photo: a real 1×1 JPEG. An upload is typed by its content, and
 * the documents bucket takes images and PDFs only, so the photo must carry
 * JPEG bytes for its `.jpg` name to hold.
 */
const DOOR_PHOTO = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
  'base64'
)

/** APP-TEMPLATE-ORDER-MANAGEMENT-014 — DAT-05 */
async function expectPhotoKeptAndServed(url: string): Promise<void> {
  const theo = await apiAs(url, THEO)
  const order = await recordBy(theo, 'orders', ['reference', 'AP-1042'])
  const photo = DOOR_PHOTO
  // Theo uploads the delivery photo into the documents bucket
  const uploaded = await theo.post('/api/buckets/documents/files', {
    multipart: { file: { name: 'ap-1042-door.jpg', mimeType: 'image/jpeg', buffer: photo } },
  })
  expect(uploaded.status(), await uploaded.text()).toBe(201)
  const { key } = (await uploaded.json()) as { key: string }
  try {
    // and keeps it on the order
    const kept = await theo.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { delivery_photo: key } },
    })
    expect(kept.status(), await kept.text()).toBe(200)
    // The bucket serves the same bytes back
    const served = await theo.get(`/api/buckets/documents/files/${key}`)
    expect(served.status()).toBe(200)
    expect(Buffer.from(await served.body()).equals(photo)).toBe(true)
  } finally {
    await theo.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { delivery_photo: null } },
    })
    await (await apiAs(url, ROSA)).delete(`/api/buckets/documents/files/${key}`)
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-112 — DAT-03 */
async function expectRemainingColumnTypes(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  // A whole number, a yes or no and a JSON document
  expect(Number.isInteger(order.fields['pieces'])).toBe(true)
  expect(typeof order.fields['white_glove']).toBe('boolean')
  expect(Array.isArray(order.fields['line_items'])).toBe(true)
  expect((order.fields['line_items'] as readonly Record<string, unknown>[])[0]).toHaveProperty(
    'sku'
  )
  // A fractional piece count is refused: the column holds whole numbers
  const fraction = await rosa.patch(`/api/tables/orders/records/${order.id}`, {
    data: { fields: { pieces: 2.5 } },
  })
  expect(fraction.status()).toBe(400)
  // A statement is keyed by a UUID (hyphenated or as 32 hex characters, as SQLite stores it)
  // and lists the orders it covers
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])
  const statement = (await listRecords(rosa, 'statements')).find(
    (s) => linkedId(s.fields['customer']) === String(studio.id)
  )
  expect(String(statement?.id).replaceAll('-', '')).toMatch(/^[0-9a-f]{32}$/i)
  expect(statement?.fields['order_references']).toEqual(['AP-1032'])
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-015 — DAT-06 */
async function expectOwnPostgresOffered(): Promise<void> {
  // The scaffold's .env.example offers the database address that moves the app to PostgreSQL
  const { env } = await scaffoldNotes()
  expect(env).toMatch(/^# DATABASE_URL=postgresql:\/\//m)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-002: Tables and their columns', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-010: DAT-01 · four tables, customers, orders, refunds and settings, each record under a key of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted on its seed
      // WHEN: Rosa lists each table through the records API
      // THEN: 6 customers, 7 orders, 3 refund requests and 1 settings row, each with its own id
      await expectFourKeyedTables(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-011: DAT-02 · an order points at its customer, the customer counts its orders back, and a refund names its order',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded orders of Alder & Pine Studio
      // WHEN: AP-1042 and its customer are read
      // THEN: the order links to the customer, whose order count matches the orders linking to it
      await expectOrdersLinkedToCustomers(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-012: DAT-03 · an order keeps a total in euros, a placing date and time and a status, a customer a plan, a monthly amount and notes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: AP-1042, Alder & Pine Studio and the settings row
      // WHEN: they are read through the API
      // THEN: each column holds a value of its kind: an amount, a date, a choice, a long text
      await expectColumnsOfTheirKind(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-126: DAT-03 · an order saved with no Placed date, from New order or through the API, is given the moment it was saved, a real date and time and never the text $now',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the orders table, whose Placed date has no default, and Mia of finance
      // WHEN: she saves an order from New order leaving Placed empty, then sends one through the API with no placing date
      // THEN: each is stamped a moment later with a date and time close to when it was saved, and the grid shows a date, not $now
      await expectPlacedDateStamped(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-013: DAT-04 · a second order under a reference already in use is refused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: AP-1042 among the seeded orders
      // WHEN: Rosa adds an order under a fresh reference, then one under AP-1042
      // THEN: the first is added, the second refused, and AP-1042 stays alone
      await expectOrderReferenceUnique(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-014: DAT-05 · a delivery photo uploaded on an order is kept in the documents bucket and served back as uploaded',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: AP-1042, and the documents bucket the template declares
      // WHEN: Theo uploads a delivery photo and keeps it on the order
      // THEN: the bucket serves the same bytes back
      await expectPhotoKeptAndServed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-112: DAT-03 · an order keeps its pieces as a whole number, white-glove delivery as yes or no and its line items as JSON, and a statement is keyed by a UUID and lists its order references',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: AP-1042 and Alder & Pine Studio's seeded statement
      // WHEN: they are read through the API, and a fractional piece count is sent
      // THEN: each column holds its kind, the fraction is refused, the statement key is a UUID and its order references read AP-1032
      await expectRemainingColumnTypes(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-015: DAT-06 · the scaffold .env.example offers DATABASE_URL, which keeps the four tables in a PostgreSQL database of the team',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded with sovrium init
      // WHEN: its .env.example is read
      // THEN: it offers DATABASE_URL with a postgresql address
      await expectOwnPostgresOffered()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-DAT-REGRESSION: the tables and their columns hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-010: four keyed tables', async () => {
        await expectFourKeyedTables(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-011: the links between them', async () => {
        await expectOrdersLinkedToCustomers(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-012: columns of their kind', async () => {
        await expectColumnsOfTheirKind(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-126: an order saved with no Placed date, from New order or through the API, is given the moment it was saved, a real date and time and never the text $now', async () => {
        await expectPlacedDateStamped(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-013: a unique order reference', async () => {
        await expectOrderReferenceUnique(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-015: the team PostgreSQL database', async () => {
        await expectOwnPostgresOffered()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-014: a delivery photo uploaded on an order is kept in the documents bucket and served back as uploaded', async () => {
        await expectPhotoKeptAndServed(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-112: an order keeps its pieces as a whole number, white-glove delivery as yes or no and its line items as JSON, and a statement is keyed by a UUID and lists its order references', async () => {
        await expectRemainingColumnTypes(app.url())
      })
    }
  )
})
