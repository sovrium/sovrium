/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LENA,
  SAM,
  SEED_DAY,
  listRecords,
  recordBy,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: automations (area AUT)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-006)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, AUT-01 to AUT-15
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 *
 * The app boots with SOVRIUM_SELF_SEED=reset, so the template's nightly reset is
 * scheduled (it never fires during a run: it is set for 04:07), with
 * COPPERLEAF_CARRIER_URL pointed at a local receiver standing in for the carrier,
 * with STOCK_SCANNER_TOKEN set to the scanner's test token, and with its mail
 * sent to Mailpit, STOCK_INBOX being a Mailpit address.
 */

const mailpit = new MailpitHelper()

/** The team inbox the reorder list is emailed to. */
const STOCK_INBOX = mailpit.email('stock-inbox')

/** The token the warehouse scanner sends; a test value, not a secret. */
const SCANNER_TOKEN = 'inventory-spec-scanner-token-4821'

const carrier: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

/** The id of a record, whether the API gives it bare or as `{ id }`. */
const idOf = (value: unknown): string =>
  String(
    typeof value === 'object' && value !== null && 'id' in value
      ? (value as { id: unknown }).id
      : value
  )

/** Record a movement through the API and return its id. */
async function recordMovement(
  page: Page,
  url: string,
  movement: {
    readonly sku: string
    readonly kind: string
    readonly quantity: number
    readonly warehouse: string
    readonly note: string
  }
): Promise<string> {
  const product = await recordBy(page.request, url, 'products', ['sku', movement.sku])
  const warehouse = await recordBy(page.request, url, 'warehouses', ['name', movement.warehouse])
  const created = await page.request.post(`${url}/api/tables/movements/records`, {
    data: {
      fields: {
        product: product.id,
        kind: movement.kind,
        quantity: movement.quantity,
        warehouse: warehouse.id,
        moved_at: SEED_DAY,
        note: movement.note,
      },
    },
  })
  expect(created.status(), await created.text()).toBeLessThan(300)
  const body = (await created.json()) as { id?: unknown; record?: { id?: unknown } }
  return idOf(body.record?.id ?? body.id)
}

/** Remove every movement whose note is `note`. */
async function removeMovements(page: Page, url: string, note: string): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'movements')).filter(
    (r) => r.fields['note'] === note
  )) {
    await page.request.delete(`${url}/api/tables/movements/records/${row.id}`)
  }
}

/** The movement whose note is `note`, once it exists. */
async function movementNoted(
  page: Page,
  url: string,
  note: string
): Promise<Record<string, unknown>> {
  return (await recordBy(page.request, url, 'movements', ['note', note])).fields
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-049 — AUT-01 */
async function expectNightlyResetScheduled(page: Page, url: string): Promise<void> {
  const response = await page.request.get(`${url}/api/admin/automations`)
  const body = (await response.json()) as {
    items: readonly { name: string; trigger: string; state: string }[]
  }
  const reset = body.items.find((item) => item.name === 'nightly-reset')
  expect(reset?.trigger).toBe('cron')
  expect(reset?.state).toBe('active')
}

/** APP-TEMPLATE-INVENTORY-050 — AUT-15 */
async function expectAutomationInTheConsole(page: Page, url: string): Promise<void> {
  // The console's run history opens, and names the automation by its label
  await page.goto(`${url}/_admin/runs`)
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await expect(
    page.locator('main').getByRole('option', { name: 'Reset the demo to its seed every night' })
  ).toHaveCount(1)
  expect((await page.request.get(`${url}/api/admin/automations/runs`)).status()).toBe(200)
}

/** APP-TEMPLATE-INVENTORY-051 — AUT-02 */
async function expectMovementStampsProduct(page: Page, url: string): Promise<void> {
  await recordMovement(page, url, {
    sku: 'TEA-SEN-100',
    kind: 'Dispatched',
    quantity: -2,
    warehouse: 'Leeds',
    note: 'AUT-02 dispatch',
  })
  try {
    await expect
      .poll(async () =>
        String(
          (await recordBy(page.request, url, 'products', ['sku', 'TEA-SEN-100'])).fields[
            'last_moved_on'
          ] ?? ''
        )
      )
      .toContain(SEED_DAY)
  } finally {
    await removeMovements(page, url, 'AUT-02 dispatch')
  }
}

/** APP-TEMPLATE-INVENTORY-052 — AUT-03 */
async function expectSupplierEditStampsReview(page: Page, url: string): Promise<void> {
  const supplier = await recordBy(page.request, url, 'suppliers', ['name', 'Meadowsweet Herbs'])
  await page.request.patch(`${url}/api/tables/suppliers/records/${supplier.id}`, {
    data: { fields: { lead_time_days: 12 } },
  })
  try {
    await expect
      .poll(async () =>
        String(
          (await recordBy(page.request, url, 'suppliers', ['name', 'Meadowsweet Herbs'])).fields[
            'reviewed_on'
          ] ?? ''
        )
      )
      .toContain(SEED_DAY)
  } finally {
    await page.request.patch(`${url}/api/tables/suppliers/records/${supplier.id}`, {
      data: { fields: { lead_time_days: 10 } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-053 — AUT-04 */
async function expectPreviousLeadTimeKept(page: Page, url: string): Promise<void> {
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(hillside.fields['lead_time_days']).toBe(28)
  const hillsideNow = async (): Promise<Record<string, unknown>> =>
    (await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])).fields

  expect(hillside.fields['previous_lead_time_days'] ?? null).toBeNull()
  try {
    // Sam moves Hillside's lead time from 28 to 31 days
    const changed = await page.request.patch(`${url}/api/tables/suppliers/records/${hillside.id}`, {
      data: { fields: { lead_time_days: 31 } },
    })
    expect(changed.status(), await changed.text()).toBe(200)

    // The 28 days it had before are kept beside the new figure
    await expect.poll(async () => (await hillsideNow())['previous_lead_time_days']).toBe(28)
    expect((await hillsideNow())['lead_time_days']).toBe(31)
  } finally {
    await page.request.patch(`${url}/api/tables/suppliers/records/${hillside.id}`, {
      data: { fields: { lead_time_days: 28 } },
    })
    // The restore is a lead-time change too; wait for it, then clear what it kept
    await expect.poll(async () => (await hillsideNow())['previous_lead_time_days']).toBe(31)
    await page.request.patch(`${url}/api/tables/suppliers/records/${hillside.id}`, {
      data: { fields: { previous_lead_time_days: null } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-054 — AUT-05 */
async function expectDeletedMovementLogged(page: Page, url: string): Promise<void> {
  const id = await recordMovement(page, url, {
    sku: 'TEA-JAS-100',
    kind: 'Adjustment',
    quantity: -1,
    warehouse: 'Bristol',
    note: 'AUT-05 miscount',
  })
  await page.request.delete(`${url}/api/tables/movements/records/${id}`)
  // The deleted movement is kept in the corrections log, with its note
  await expect
    .poll(async () =>
      JSON.stringify((await listRecords(page.request, url, 'corrections')).map((r) => r.fields))
    )
    .toContain('AUT-05 miscount')
}

/** APP-TEMPLATE-INVENTORY-055 — AUT-06 */
async function expectCountWebhookAdjusts(page: Page, url: string): Promise<void> {
  const count = (
    authorization: string | undefined,
    note: string,
    sku = 'ACC-INF-001',
    quantity: unknown = -1
  ) =>
    fetch(`${url}/api/automations/stock-count/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authorization === undefined ? {} : { authorization }),
      },
      body: JSON.stringify({ sku, warehouse: 'Bristol', quantity, note }),
    })

  // A count posted without the scanner's token is refused, and moves no stock
  expect((await count(undefined, 'AUT-06 unsigned count')).status).toBe(401)
  expect((await count('Bearer not-the-scanner', 'AUT-06 unsigned count')).status).toBe(401)

  // A count with the token but a SKU no product carries is refused with its reason
  const unknown = await count(`Bearer ${SCANNER_TOKEN}`, 'AUT-06 unknown count', 'NOPE-1')
  expect(unknown.status).toBe(422)
  const refusal = (await unknown.json()) as { error?: string; message?: string }
  expect(refusal.error).toBe('unknown_sku')
  expect(refusal.message).toContain('NOPE-1')

  // A count whose quantity is not a whole number is refused with its reason too
  const worded = await count(`Bearer ${SCANNER_TOKEN}`, 'AUT-06 worded count', undefined, 'twelve')
  expect(worded.status).toBe(422)
  const wordedRefusal = (await worded.json()) as { error?: string; message?: string }
  expect(wordedRefusal.error).toBe('invalid_quantity')
  expect(wordedRefusal.message).toContain('whole number')
  expect(wordedRefusal.message).toContain('twelve')

  // The scanner, sending its token, is answered and its count recorded
  const received = await count(`Bearer ${SCANNER_TOKEN}`, 'AUT-06 count')
  expect(received.status).toBeLessThan(300)
  try {
    await expect
      .poll(async () => (await movementNoted(page, url, 'AUT-06 count'))['kind'])
      .toBe('Adjustment')
    // …and the refused counts, posted before it, left nothing on the ledger
    const ledger = await listRecords(page.request, url, 'movements')
    expect(ledger.filter((r) => r.fields['note'] === 'AUT-06 unsigned count')).toHaveLength(0)
    expect(ledger.filter((r) => r.fields['note'] === 'AUT-06 unknown count')).toHaveLength(0)
    expect(ledger.filter((r) => r.fields['note'] === 'AUT-06 worded count')).toHaveLength(0)
  } finally {
    await removeMovements(page, url, 'AUT-06 count')
    await removeMovements(page, url, 'AUT-06 unsigned count')
    await removeMovements(page, url, 'AUT-06 unknown count')
    await removeMovements(page, url, 'AUT-06 worded count')
  }
}

/** APP-TEMPLATE-INVENTORY-056 — AUT-07 */
async function expectRecountButton(page: Page, url: string): Promise<void> {
  const product = await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])
  const clicked = await page.request.post(
    `${url}/api/tables/products/records/${product.id}/buttons/request_recount`
  )
  expect(clicked.status()).toBeLessThan(300)
  try {
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'products', ['sku', 'TEA-ERL-250'])).fields[
            'recount_requested'
          ]
      )
      .toBe(true)
  } finally {
    await page.request.patch(`${url}/api/tables/products/records/${product.id}`, {
      data: { fields: { recount_requested: false } },
    })
  }
}

/** APP-TEMPLATE-INVENTORY-057 — AUT-09 */
async function expectReorderListWritten(page: Page, url: string): Promise<void> {
  const run = await page.request.post(`${url}/api/automations/reorder-list/trigger`, { data: {} })
  expect(run.status()).toBeLessThan(300)
  // A reorder list naming the three products under their level, and no other
  await expect
    .poll(async () =>
      JSON.stringify((await listRecords(page.request, url, 'reorder_lists')).map((r) => r.fields))
    )
    .toContain('Assam breakfast tea 250 g')
  const lists = JSON.stringify(
    (await listRecords(page.request, url, 'reorder_lists')).map((r) => r.fields)
  )
  expect(lists).toContain('Sencha 100 g')
  expect(lists).toContain('Peppermint leaf 100 g')
  expect(lists).not.toContain('Earl Grey')
  for (const row of await listRecords(page.request, url, 'reorder_lists')) {
    await page.request.delete(`${url}/api/tables/reorder_lists/records/${row.id}`)
  }
}

/** APP-TEMPLATE-INVENTORY-058 — AUT-10 */
async function expectDispatchRoutedByWarehouse(page: Page, url: string): Promise<void> {
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  const userId = (email: string): string => users.users.find((u) => u.email === email)?.id ?? ''
  for (const [warehouse, checker] of [
    ['Leeds', SAM],
    ['Bristol', LENA],
  ] as const) {
    const note = `AUT-10 dispatch from ${warehouse}`
    await recordMovement(page, url, {
      sku: 'TEA-ERL-250',
      kind: 'Dispatched',
      quantity: -3,
      warehouse,
      note,
    })
    try {
      await expect
        .poll(async () =>
          JSON.stringify((await movementNoted(page, url, note))['checked_by'] ?? null)
        )
        .toContain(userId(checker))
    } finally {
      await removeMovements(page, url, note)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-059 — AUT-11 */
async function expectBatchCodeFromCode(page: Page, url: string): Promise<void> {
  await recordMovement(page, url, {
    sku: 'TEA-ASM-250',
    kind: 'Received',
    quantity: 12,
    warehouse: 'Leeds',
    note: 'AUT-11 delivery',
  })
  try {
    await expect
      .poll(async () =>
        String((await movementNoted(page, url, 'AUT-11 delivery'))['batch_code'] ?? '')
      )
      .toBe(`TEA-ASM-250-${SEED_DAY.replaceAll('-', '')}`)
  } finally {
    await removeMovements(page, url, 'AUT-11 delivery')
  }
}

/** APP-TEMPLATE-INVENTORY-060 — AUT-12 */
async function expectDispatchSentToCarrier(page: Page, url: string): Promise<void> {
  const receiver = carrier.receiver
  if (receiver === undefined) throw new Error('the carrier receiver did not start')
  await recordMovement(page, url, {
    sku: 'TEA-JAS-100',
    kind: 'Dispatched',
    quantity: -4,
    warehouse: 'Bristol',
    note: 'AUT-12 dispatch to The Tea Room',
  })
  try {
    // The carrier is told, with the product and the quantity
    await expect
      .poll(() => JSON.stringify(receiver.received.map((r) => r.body)), { timeout: 30_000 })
      .toContain('Jasmine pearls 100 g')
  } finally {
    await removeMovements(page, url, 'AUT-12 dispatch to The Tea Room')
  }
}

/** APP-TEMPLATE-INVENTORY-061 — AUT-14 */
async function expectCountUploadPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/movements/count-upload`)
  await expect(page.getByRole('heading', { level: 1, name: 'Upload a stock count' })).toBeVisible()
  // The page takes a CSV file of counts
  await expect(page.locator('input[type="file"]')).toHaveAttribute('accept', /csv/)
}

/** APP-TEMPLATE-INVENTORY-121 — AUT-12 */
async function expectReorderListEmailed(page: Page, url: string): Promise<void> {
  const askedAt = Date.now()
  const run = await page.request.post(`${url}/api/automations/reorder-list/trigger`, { data: {} })
  expect(run.status()).toBeLessThan(300)
  try {
    // The team inbox receives the list, counted in its subject
    const mail = await mailpit.waitForEmail(
      (e) => e.To[0]?.Address === STOCK_INBOX && new Date(e.Created).getTime() >= askedAt - 1000,
      { timeout: 30_000 }
    )
    expect(mail.Subject).toBe(`Reorder list of ${SEED_DAY}: 3 products`)
    // …and names the three products under their level in its body, and no other
    const body = mail.Text || mail.HTML
    expect(body).toContain('Assam breakfast tea 250 g')
    expect(body).toContain('Sencha 100 g')
    expect(body).toContain('Peppermint leaf 100 g')
    expect(body).not.toContain('Earl Grey')
  } finally {
    for (const row of await listRecords(page.request, url, 'reorder_lists')) {
      await page.request.delete(`${url}/api/tables/reorder_lists/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-INVENTORY-122 — AUT-10 */
async function expectCountSheetLinesRecorded(page: Page, url: string): Promise<void> {
  const leeds = await recordBy(page.request, url, 'warehouses', ['name', 'Leeds'])
  const assam = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  const title = 'AUT-10 Leeds, aisle 3'
  const brokenTitle = 'AUT-10 Leeds, aisle 4'
  const note = `Count sheet: ${title}`
  const brokenNote = `Count sheet: ${brokenTitle}`

  const send = async (sheetTitle: string, name: string, csv: string): Promise<void> => {
    const sent = await page.request.post(`${url}/api/forms/count-upload/submissions`, {
      multipart: {
        title: sheetTitle,
        warehouse: leeds.id,
        file: { name, mimeType: 'text/csv', buffer: Buffer.from(csv) },
      },
    })
    expect(sent.status(), await sent.text()).toBeLessThan(300)
  }
  const stampOf = async (sheetTitle: string): Promise<readonly unknown[]> => {
    const upload = (await recordBy(page.request, url, 'count_uploads', ['title', sheetTitle]))
      .fields
    return [upload['lines_read'], upload['units_counted'], upload['set_aside'], upload['result']]
  }

  try {
    // A counter sends a two-line sheet for Leeds: one known SKU, one no product carries
    await send(title, 'leeds-aisle-3.csv', 'sku,quantity\nTEA-ASM-250,2\nNOPE-1,3\n')

    // The upload counts only the line it recorded, and names the one it set aside and why
    await expect
      .poll(() => stampOf(title))
      .toEqual([1, 2, 'NOPE-1: no product has this SKU', 'Recorded 1 of 2 lines; 1 set aside.'])

    // The known line is one Adjustment of 2 on the Assam tea, in Leeds; the unknown one is not recorded
    const recorded = (await listRecords(page.request, url, 'movements')).filter(
      (r) => r.fields['note'] === note
    )
    expect(recorded).toHaveLength(1)
    const adjustment = recorded[0]?.fields ?? {}
    expect(adjustment['kind']).toBe('Adjustment')
    expect(Number(adjustment['quantity'])).toBe(2)
    expect(idOf(adjustment['product'])).toBe(String(assam.id))
    expect(idOf(adjustment['warehouse'])).toBe(String(leeds.id))

    // A sheet that cannot be read (a quote opened and never closed) records nothing, and
    // the upload says so and what the file needs
    await send(brokenTitle, 'leeds-aisle-4.csv', 'sku,quantity\n"TEA-ASM-250,2\n')
    await expect
      .poll(async () => (await stampOf(brokenTitle))[3])
      .toBe(
        'Nothing recorded: the file could not be read. It needs a header line sku,quantity, then one line per product.'
      )
    const broken = await stampOf(brokenTitle)
    expect(broken.slice(0, 2)).toEqual([0, 0])
    expect(
      (await listRecords(page.request, url, 'movements')).filter(
        (r) => r.fields['note'] === brokenNote
      )
    ).toHaveLength(0)
  } finally {
    await removeMovements(page, url, note)
    await removeMovements(page, url, brokenNote)
    for (const row of (await listRecords(page.request, url, 'count_uploads')).filter(
      (r) => r.fields['title'] === title || r.fields['title'] === brokenTitle
    )) {
      await page.request.delete(`${url}/api/tables/count_uploads/records/${row.id}`)
    }
  }
}

test.describe('US-TEMPLATE-INVENTORY-006: Automations', () => {
  test.beforeAll(async () => {
    carrier.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await carrier.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    SOVRIUM_SELF_SEED: 'reset',
    COPPERLEAF_CARRIER_URL: `${carrier.receiver?.url ?? 'http://127.0.0.1:9'}/dispatches`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
    STOCK_SCANNER_TOKEN: SCANNER_TOKEN,
    STOCK_INBOX,
    ...mailpit.getSmtpEnv('stock@copperleaf.example', { fromName: 'Copperleaf Tea Co.' }),
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-049: AUT-01 · the nightly reset is scheduled on its cron once the host allows the app to reseed itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with SOVRIUM_SELF_SEED=reset
      // WHEN: Sam lists the automations
      // THEN: nightly-reset is a cron automation, active
      await expectNightlyResetScheduled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-050: AUT-15 · the console run history names the nightly reset by its label, for the admin to follow its runs',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam in the console
      // WHEN: he opens the run history
      // THEN: it opens and offers the reset by its label
      await expectAutomationInTheConsole(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-051: AUT-02 · the template adds an automation that, when a movement is recorded, stamps the product with the day of its last movement',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where products carry last_moved_on and an automation on created movements fills it
      // WHEN: a dispatch of the sencha is recorded
      // THEN: the sencha's last movement is today
      await expectMovementStampsProduct(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-052: AUT-03 · the template adds an automation that, when a supplier is edited, writes the day it was last reviewed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where suppliers carry reviewed_on and an automation on updated suppliers fills it
      // WHEN: Sam changes Meadowsweet's lead time
      // THEN: Meadowsweet was reviewed today
      await expectSupplierEditStampsReview(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-053: AUT-04 · an automation watching the lead time of a supplier keeps the lead time it had before the change',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: suppliers carry previous_lead_time_days, filled by an automation watching lead_time_days
      // WHEN: Sam moves Hillside Estates' lead time from 28 to 31 days
      // THEN: its previous lead time reads 28 and its lead time 31
      await expectPreviousLeadTimeKept(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-054: AUT-05 · the template adds a corrections log and an automation that writes each deleted movement into it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a corrections table and an automation on deleted movements exist
      // WHEN: a miscounted adjustment is recorded, then deleted
      // THEN: the corrections log names it
      await expectDeletedMovementLogged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-055: AUT-06 · the stock-count webhook turns a count posted with the scanner token into an Adjustment movement, refuses a count without it, and answers 422 with the reason for an unknown SKU or a quantity that is not a whole number',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the stock-count webhook, guarded by the STOCK_SCANNER_TOKEN bearer token
      // WHEN: a count of the infuser is posted without the token, a count of an unknown SKU with it, a count of twelve in words with it, then the infuser with it
      // THEN: the first is refused with 401, the second with 422 unknown_sku, the third with 422 invalid_quantity, none records anything, and the last is an Adjustment on the ledger
      await expectCountWebhookAdjusts(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-056: AUT-07 · the template adds a Request a recount button to products that runs an automation flagging the product',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where products carry a request_recount button and a recount_requested flag
      // WHEN: Sam presses it on the Earl Grey
      // THEN: the Earl Grey is flagged for a recount
      await expectRecountButton(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-057: AUT-09 · the template adds a reorder-list automation that lists the products under their level into a Reorder list record',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a reorder_lists table and a reorder-list automation exist
      // WHEN: Sam runs it
      // THEN: a reorder list names the three products to reorder and no other
      await expectReorderListWritten(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-058: AUT-10 · the template routes each new dispatch to a checker, Sam for Leeds and Lena for Bristol',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where movements carry checked_by and a router step fills it by warehouse
      // WHEN: a dispatch leaves Leeds, then Bristol
      // THEN: Sam checks the first and Lena the second
      await expectDispatchRoutedByWarehouse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-059: AUT-11 · the template adds a batch code to deliveries, computed by a code step from the SKU and the date',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where movements carry batch_code and a code step writes it
      // WHEN: a delivery of the Assam tea is recorded today
      // THEN: its batch code is the SKU followed by the day
      await expectBatchCodeFromCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-060: AUT-12 · the template sends each dispatch to the carrier at COPPERLEAF_CARRIER_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation posts dispatches to COPPERLEAF_CARRIER_URL
      // WHEN: a dispatch of jasmine pearls is recorded
      // THEN: the carrier receives it, naming the product
      await expectDispatchSentToCarrier(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-061: AUT-14 · the template adds an Upload a stock count page that reads a CSV file of counts into adjustments',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /movements/count-upload hands a file to a file-reading automation
      // WHEN: Sam opens it
      // THEN: the page takes a CSV file of counts
      await expectCountUploadPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-121: AUT-12 · the reorder-list automation emails the list to STOCK_INBOX, counted in its subject and named line by line in its body',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, its mail sent through SMTP and STOCK_INBOX set to the team inbox
      // WHEN: Sam runs the reorder list
      // THEN: the inbox receives "Reorder list of <today>: 3 products", naming the three products to reorder
      await expectReorderListEmailed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-122: AUT-10 · each line of an uploaded count sheet is looped over, a known SKU recorded as an Adjustment in the sheet warehouse, an unknown one set aside with its reason, and a sheet that cannot be read records nothing and says so',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the count-upload form, whose automation checks the sheet's lines and loops over the good ones
      // WHEN: a Leeds sheet of TEA-ASM-250,2 and NOPE-1,3 is sent, then a sheet with a quote never closed
      // THEN: one Adjustment of 2 on the Assam tea in Leeds, the upload reads 1 line, 2 units and NOPE-1 set aside;
      // the broken sheet records nothing and its upload says the file could not be read
      await expectCountSheetLinesRecorded(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-AUT-REGRESSION: the automation the template ships is scheduled and kept in the console',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-049: the nightly reset is scheduled', async () => {
        await expectNightlyResetScheduled(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-050: the console and its runs', async () => {
        await expectAutomationInTheConsole(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-051: a movement stamps its product', async () => {
        await expectMovementStampsProduct(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-052: an edited supplier stamps its review', async () => {
        await expectSupplierEditStampsReview(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-054: a deleted movement is logged', async () => {
        await expectDeletedMovementLogged(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-055: the scanner webhook', async () => {
        await expectCountWebhookAdjusts(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-056: the recount button', async () => {
        await expectRecountButton(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-057: the reorder list', async () => {
        await expectReorderListWritten(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-058: the dispatch router', async () => {
        await expectDispatchRoutedByWarehouse(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-059: the batch code from code', async () => {
        await expectBatchCodeFromCode(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-060: the carrier notice', async () => {
        await expectDispatchSentToCarrier(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-061: the count-sheet upload', async () => {
        await expectCountUploadPage(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-053: the previous lead time kept', async () => {
        await expectPreviousLeadTimeKept(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-121: the reorder list emailed', async () => {
        await expectReorderListEmailed(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-122: the count-sheet lines recorded', async () => {
        await expectCountSheetLinesRecorded(page, url)
      })
    }
  )
})
