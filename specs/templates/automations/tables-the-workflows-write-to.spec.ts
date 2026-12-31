/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ARI,
  LOU,
  SEEDED_TABLES,
  apiAs,
  expectDrawerToShow,
  listRecords,
  openedDrawer,
  recordBy,
  removeOrders,
  sendSale,
  signIn,
  useSeededTemplate,
} from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: tables the workflows write to (area DAT)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-002)
 * Rows: docs/user-stories/template-apps/automations/stories.md, DAT-01 to DAT-05
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 *
 * The app boots against the E2E AI mock (`ai.getEnv()`), never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-009 — DAT-01 */
async function expectTypedTables(page: Page, url: string): Promise<void> {
  // The three tables the workflows write to hold what the seed wrote
  for (const [table, count] of SEEDED_TABLES) {
    expect(await listRecords(page.request, url, table), table).toHaveLength(count)
  }

  // Each field keeps its kind: a total in euros, a count, a status from its list, a date
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1040'])
  expect(order.fields['total']).toBe(31)
  expect(order.fields['items']).toBe(2)
  expect(order.fields['channel']).toBe('Market stall')
  expect(String(order.fields['received_at'])).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  const digest = (await listRecords(page.request, url, 'digests'))[0]
  expect(String(digest?.fields['day'])).toMatch(/^\d{4}-\d{2}-\d{2}/)
  expect(typeof digest?.fields['revenue']).toBe('number')

  // A sale the webhook writes lands in the same typed fields, its total a number
  const sent = await sendSale(url, {
    ref: 'BC-7001',
    email: 'ines.roux@example.com',
    total: 64.5,
    items: 2,
    channel: 'Wholesale',
  })
  expect(sent.status).toBeLessThan(300)
  try {
    const written = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7001'])
    expect(written.fields['total']).toBe(64.5)
    expect(written.fields['items']).toBe(2)
    expect(written.fields['status']).toBe('New')
  } finally {
    await removeOrders(page.request, url, 'BC-7001')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-010 — DAT-02 */
async function expectOrdersLinkTheirBuyer(page: Page, url: string): Promise<void> {
  // A Buyers table, each buyer once, the orders linked to her
  const buyers = await listRecords(page.request, url, 'buyers')
  const june = buyers.find((b) => b.fields['email'] === 'june.park@example.com')
  expect(june).toBeDefined()
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1040'])
  expect(JSON.stringify(order.fields['buyer'])).toContain(String(june?.id))
}

/** APP-TEMPLATE-AUTOMATIONS-011 — DAT-03 */
async function expectAverageItemPrice(page: Page, url: string): Promise<void> {
  // 31 € for 2 items is 15.50 € an item, computed by a formula, never typed
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1040'])
  expect(order.fields['average_item_price']).toBe(15.5)
}

/** APP-TEMPLATE-AUTOMATIONS-012 — DAT-04 */
async function expectFailureExplained(page: Page, url: string): Promise<void> {
  await ai.seedResponse(
    'parcel weight',
    'The warehouse would not take the parcel: it weighs more than its limit.'
  )
  // A failure the workflow writes, with its error as the warehouse sent it
  const created = await page.request.post(`${url}/api/tables/failures/records`, {
    data: {
      fields: {
        workflow: 'notify-warehouse',
        error: 'HTTP 422 from the warehouse: parcel weight 31 kg over the 30 kg limit (BC-7003)',
        attempts: 1,
        status: 'Open',
      },
    },
  })
  expect(created.status()).toBe(201)
  const id = ((await created.json()) as { id: string | number }).id
  try {
    // The AI field explains the error in plain words: the model's answer replaces the local draft
    await expect
      .poll(
        async () =>
          String(
            (await listRecords(page.request, url, 'failures', '&view=all_failures')).find(
              (f) => String(f.id) === String(id)
            )?.fields['explanation'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toBe('The warehouse would not take the parcel: it weighs more than its limit.')
  } finally {
    await page.request.delete(`${url}/api/tables/failures/records/${id}`)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-013 — DAT-05 */
async function expectOrderEnrichedWithCompany(page: Page, url: string): Promise<void> {
  await ai.seedResponse('papeterie-lumen', 'Papeterie Lumen')
  const sent = await sendSale(url, {
    ref: 'BC-7002',
    email: 'achats@papeterie-lumen.example',
    total: 310,
    items: 40,
    channel: 'Wholesale',
  })
  expect(sent.status).toBeLessThan(300)
  try {
    // The order gets the company behind its email, filled in by the AI once it exists
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7002'])).fields[
              'company'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('Papeterie Lumen')
  } finally {
    await removeOrders(page.request, url, 'BC-7002')
  }
}

/** Noa, the packer the seed adds as a viewer. */
const NOA = 'noa.levi@birchandco.example'

/** APP-TEMPLATE-AUTOMATIONS-101 — DAT-02 */
async function expectViewerOpensOrderDrawer(page: Page, url: string): Promise<void> {
  // Noa, a viewer, opens the wholesale order BC-1034 at its own address on the Orders page
  await page.context().clearCookies()
  await signIn(page, url, NOA)
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1034'])
  await page.goto(`${url}/orders?record=${order.id}`)
  // Its drawer is titled by the order, reads the buyer by her email, and lists each line once
  const drawer = openedDrawer(page)
  await expect(drawer.getByRole('heading', { name: 'BC-1034' }).first()).toBeVisible()
  await expectDrawerToShow(drawer, 'orders@paperbarn.example')
  await expectDrawerToShow(drawer, 'NB-A5-DOT')
  const text = await drawer.innerText()
  for (const sku of ['NB-A5-DOT', 'CARD-KRAFT-10']) {
    expect(text.split(sku).length - 1, sku).toBe(1)
  }
  // The buyer's name, which a viewer may not read, appears nowhere in it
  expect(text).not.toContain('Paper Barn buying desk')
  // Nor does the warehouse resend, which is the team's: not in her sheet, not in her API answer
  expect(text).not.toMatch(/Resend to warehouse|resend_to_warehouse/)
  const read = await page.request.get(`${url}/api/tables/orders/records/${order.id}`)
  expect(read.status()).toBe(200)
  expect(Object.keys(((await read.json()) as { fields: object }).fields)).not.toContain(
    'resend_to_warehouse'
  )
}

/** APP-TEMPLATE-AUTOMATIONS-105 — DAT-01 */
async function expectHandTypedOrderReceivedNow(page: Page, url: string): Promise<void> {
  // Lou types an order in by hand, with no received date
  const created = await page.request.post(`${url}/api/tables/orders/records`, {
    data: {
      fields: { order_ref: 'BC-7003', customer_email: 'walk.in@example.com', channel: 'Web shop' },
    },
  })
  expect(created.status()).toBe(201)
  try {
    // It reads a real date and time, within a minute of now, never the word "now"
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7003'])).fields[
              'received_at'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    const received = String(
      (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7003'])).fields['received_at']
    )
    expect(received).not.toContain('now')
    expect(Math.abs(Date.now() - Date.parse(received))).toBeLessThan(60_000)
  } finally {
    await removeOrders(page.request, url, 'BC-7003')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-098 — DAT-02 */
async function expectViewerReadsOrderBuyerAndLines(url: string): Promise<void> {
  // Over the records API she reads the orders, their lines and the buyers' emails only
  const noa = await apiAs(url, NOA)
  try {
    expect((await listRecords(noa, url, 'orders')).length).toBeGreaterThan(0)
    const lines = (await listRecords(noa, url, 'order_lines')).filter(
      (l) => l.fields['order_ref'] === 'BC-1034'
    )
    expect(lines.map((l) => l.fields['sku']).sort()).toEqual(['CARD-KRAFT-10', 'NB-A5-DOT'])
    const buyer = (await listRecords(noa, url, 'buyers')).find(
      (b) => b.fields['email'] === 'orders@paperbarn.example'
    )
    expect(buyer, 'the buyer, by her email').toBeDefined()
    expect(buyer?.fields['name']).toBeUndefined()
    expect(buyer?.fields['company']).toBeUndefined()
    // The digests, the failures and the follow-up rules are not hers to read: 404
    for (const table of ['digests', 'failures', 'follow_up_rules']) {
      expect((await noa.get(`${url}/api/tables/${table}/records`)).status(), table).toBe(404)
    }
  } finally {
    await noa.dispose()
  }

  // Ari, a member, reads every table, and the buyer's name with her email
  const ari = await apiAs(url, ARI)
  try {
    for (const table of [
      'orders',
      'order_lines',
      'buyers',
      'digests',
      'failures',
      'follow_up_rules',
    ]) {
      expect((await ari.get(`${url}/api/tables/${table}/records`)).status(), table).toBe(200)
    }
    const buyer = (await listRecords(ari, url, 'buyers')).find(
      (b) => b.fields['email'] === 'orders@paperbarn.example'
    )
    expect(buyer?.fields['name']).toBe('Paper Barn buying desk')
  } finally {
    await ari.dispose()
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-002: Tables the workflows write to', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-009: DAT-01 · the orders, digests and failures the workflows write are tables of typed fields, and a sale lands in them as numbers and dates',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Lou signed in
      // WHEN: she reads the three tables, then the shop sends a wholesale sale
      // THEN: each table holds its seeded rows, each field its kind, and the sale is a New order with a numeric total
      await expectTypedTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-010: DAT-02 · the template adds a Buyers table and links each order to its buyer by email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares buyers and a link from orders
      // WHEN: Lou reads the buyers and the order BC-1040
      // THEN: June Park is a buyer, and BC-1040 is linked to her
      await expectOrdersLinkTheirBuyer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-011: DAT-03 · the template adds an Average item price formula to orders, the total divided by the items',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders declare the formula field
      // WHEN: Lou reads BC-1040, 31 euros for 2 items
      // THEN: its average item price reads 15.50
      await expectAverageItemPrice(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-012: DAT-04 · the template adds an AI field to failures that explains each error in plain words',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where failures declare an AI field over the error
      // WHEN: a failure is written with the warehouse refusing a parcel's weight
      // THEN: its explanation reads the answer the AI wrote for it
      await expectFailureExplained(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-013: DAT-05 · the template gives orders a Company field the AI fills from the customer email once the order exists',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders carry an ai-generate company field read from customer_email
      // WHEN: a wholesale sale from papeterie-lumen.example arrives
      // THEN: the order names Papeterie Lumen as its company
      await expectOrderEnrichedWithCompany(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-098: DAT-02 · over the records API a viewer reads the orders, their lines and only the buyers' emails, and is answered 404 on digests, failures and follow-up rules, while a member reads every table",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Noa, a viewer, and Ari, a member
      // WHEN: each reads the six tables over the records API
      // THEN: Noa reads the orders, BC-1034's two lines and the buyer's email but not her name, and is answered 404 on the three others; Ari reads all six and the buyer's name
      await expectViewerReadsOrderBuyerAndLines(app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-101: DAT-02 · a viewer opens an order in its drawer and reads its buyer by email and its lines',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Noa, a viewer, who may only read the orders, their lines and the buyers' emails
      // WHEN: she opens BC-1034 at its own address on the Orders page
      // THEN: the drawer is titled BC-1034, shows orders@paperbarn.example and each SKU of its lines once, and never the buyer's name
      await expectViewerOpensOrderDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-105: DAT-01 · an order typed in by hand, with no received date, reads the date and time it was written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, and an order with no received date
      // WHEN: she writes BC-7003 through the records API
      // THEN: its received_at reads an ISO date-time within a minute of now, never "now"
      await expectHandTypedOrderReceivedNow(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-DAT-REGRESSION: the tables the workflows write to hold typed records',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-009: three typed tables', async () => {
        await expectTypedTables(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-010: adds a Buyers table and links each order to its buyer by email', async () => {
        await expectOrdersLinkTheirBuyer(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-011: adds an Average item price formula to orders, the total divided by the items', async () => {
        await expectAverageItemPrice(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-012: adds an AI field to failures that explains each error in plain words', async () => {
        await expectFailureExplained(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-013: gives orders a Company field the AI fills from the customer email once the order exists', async () => {
        await expectOrderEnrichedWithCompany(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-098: what a viewer and a member read over the API', async () => {
        await expectViewerReadsOrderBuyerAndLines(url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-105: an order typed in by hand reads when it was written', async () => {
        await expectHandTypedOrderReceivedNow(page, url)
      })

      // Last: Noa signs in on the page here
      await test.step('APP-TEMPLATE-AUTOMATIONS-101: a viewer opens an order in its drawer', async () => {
        await expectViewerOpensOrderDrawer(page, url)
      })
    }
  )
})
