/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ARI,
  LOU,
  WEBHOOK_TOKEN,
  listRecords,
  listRuns,
  removeOrders,
  signIn,
  useSeededTemplate,
  userIdOf,
} from './birch'
import type { RecordRow } from './birch'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: forms that start a workflow (area FRM)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-005)
 * Rows: docs/user-stories/template-apps/automations/stories.md, FRM-01 to FRM-06
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

const ORDER_FORM = '/forms/order'

/** The password the shop gives its stockists for the wholesale reorder form. */
const WHOLESALE_FORM_PASSWORD = 'birch-stockists-2026'

/**
 * When this file's criteria sent an answer to the order form: the spam limit
 * counts every answer from one address over a rolling minute, so the limit
 * criterion takes off the ones sent just before it.
 */
const answeredAt: number[] = []

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-019 — FRM-01 */
async function expectOrderFormWritesAnOrder(page: Page, url: string): Promise<void> {
  // A buyer with no account answers the order form
  const sent = await fetch(`${url}/api/forms/order/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      order_ref: 'BC-7101',
      customer_email: 'clara.weiss@example.com',
      items: 3,
      channel: 'Web shop',
    }),
  })
  expect(sent.status).toBe(201)
  answeredAt.push(Date.now())
  try {
    // The answer is a New order in the Orders table
    const order = (await listRecords(page.request, url, 'orders')).find(
      (r) => r.fields['order_ref'] === 'BC-7101'
    )
    expect(order?.fields['status']).toBe('New')
    expect(order?.fields['customer_email']).toBe('clara.weiss@example.com')
  } finally {
    await removeOrders(page.request, url, 'BC-7101')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-020 — FRM-02 */
async function expectPurchaseOrderUpload(anonymous: Page, url: string): Promise<void> {
  // The order form takes a purchase order as a file
  await anonymous.goto(`${url}${ORDER_FORM}`)
  const upload = anonymous.getByLabel(/^Purchase order/)
  await expect(upload).toHaveAttribute('type', 'file')
  await upload.setInputFiles({
    name: 'po-7102.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% purchase order BC-7102\n'),
  })
  await expect(anonymous.getByText('po-7102.pdf', { exact: true })).toBeVisible()
}

/** The Channel question: a single-select drawn as a combobox button with a listbox. */
const channelPicker = (form: Page): Locator => form.locator('#field-channel')

async function pickChannel(form: Page, channel: string): Promise<void> {
  await channelPicker(form).click()
  await form.getByRole('option', { name: channel, exact: true }).click()
  await expect(channelPicker(form)).toHaveText(new RegExp(channel))
}

/** APP-TEMPLATE-AUTOMATIONS-021 — FRM-03 */
async function expectChannelPrefilled(anonymous: Page, url: string): Promise<void> {
  // A link carrying the channel opens the form with the channel already chosen
  await anonymous.goto(`${url}${ORDER_FORM}?channel=Wholesale`)
  const channel = channelPicker(anonymous)
  await expect(channel).toHaveAttribute('role', 'combobox')
  await expect(channel).toHaveText(/Wholesale/)
  // And the question shown for a wholesale buyer is already there
  await expect(anonymous.getByLabel(/^Company name/)).toBeVisible()
}

/** APP-TEMPLATE-AUTOMATIONS-022 — FRM-04 */
async function expectCompanyAskedOfWholesale(anonymous: Page, url: string): Promise<void> {
  await anonymous.goto(`${url}${ORDER_FORM}`)
  const company = anonymous.getByLabel(/^Company name/)
  // The company is asked only of a wholesale buyer
  await expect(company).toBeHidden()
  await pickChannel(anonymous, 'Wholesale')
  await expect(company).toBeVisible()
  await pickChannel(anonymous, 'Web shop')
  await expect(company).toBeHidden()
}

/** APP-TEMPLATE-AUTOMATIONS-023 — FRM-05 */
async function expectOrderFormLimitsOneAddress(page: Page, url: string): Promise<void> {
  // Ten answers a minute from one address are taken, as on every form; the eleventh is refused
  const refs = Array.from({ length: 11 }, (_, index) => `BC-${String(7181 + index)}`)
  const statuses: number[] = []
  // An answer about to leave the window is waited out, so the count below is exact
  const leaving = answeredAt.filter((at) => Date.now() - at >= 45_000 && Date.now() - at < 61_000)
  if (leaving.length > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, 61_000 - (Date.now() - Math.min(...leaving)))
    )
  }
  const earlier = answeredAt.filter((at) => Date.now() - at < 61_000).length
  const taken = Math.max(0, 10 - earlier)
  try {
    for (const ref of refs) {
      const sent = await fetch(`${url}/api/forms/order/submissions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          order_ref: ref,
          customer_email: 'burst@example.com',
          items: 1,
          channel: 'Web shop',
        }),
      })
      statuses.push(sent.status)
      if (sent.status === 201) answeredAt.push(Date.now())
    }
    // Counting the answers this file sent in the minute before, the eleventh of the minute is refused
    expect(statuses.slice(0, taken)).toEqual(Array.from({ length: taken }, () => 201))
    expect(statuses.slice(taken)).toEqual(Array.from({ length: refs.length - taken }, () => 429))
  } finally {
    for (const ref of refs) await removeOrders(page.request, url, ref)
  }
}

/** The order whose reference is `ref`, once it exists. */
async function orderCalled(page: Page, url: string, ref: string): Promise<RecordRow | undefined> {
  return (await listRecords(page.request, url, 'orders')).find((r) => r.fields['order_ref'] === ref)
}

/** Wait until the order `ref` is completed: linked to its buyer, numbered and labelled. */
async function completedOrder(page: Page, url: string, ref: string): Promise<RecordRow> {
  await expect
    .poll(async () => String((await orderCalled(page, url, ref))?.fields['packing_label'] ?? ''), {
      timeout: 30_000,
    })
    .toContain(ref)
  const order = await orderCalled(page, url, ref)
  if (order === undefined) throw new Error(`no order ${ref}`)
  return order
}

/** The approval a complete-order run of the order `ref` waits on. */
async function approvalFor(
  page: Page,
  url: string,
  ref: string
): Promise<{ readonly runId: string; readonly approvalId: string }> {
  await expect
    .poll(
      async () =>
        (await listRuns(page.request, url)).find(
          (run) =>
            run.automationName === 'complete-order' && JSON.stringify(run.triggerData).includes(ref)
        )?.status,
      { timeout: 30_000 }
    )
    .toBe('waiting-approval')
  const run = (await listRuns(page.request, url)).find(
    (r) => r.automationName === 'complete-order' && JSON.stringify(r.triggerData).includes(ref)
  )
  const listed = await page.request.get(`${url}/api/automations/approvals?status=pending`)
  expect(listed.status()).toBe(200)
  const approval = (
    (await listed.json()) as {
      readonly approvals: readonly { readonly runId: string; readonly approvalId: string }[]
    }
  ).approvals.find((a) => a.runId === run?.id)
  if (approval === undefined) throw new Error(`no approval pending for ${ref}`)
  return approval
}

/** A stockist's reorder through the wholesale form, the password typed first. */
async function sendWholesaleReorder(url: string, answer: Record<string, unknown>): Promise<number> {
  const stockist = await request.newContext({ baseURL: url })
  try {
    await stockist.post('/forms/wholesale', {
      form: { password: WHOLESALE_FORM_PASSWORD },
      maxRedirects: 0,
    })
    const sent = await stockist.post('/api/forms/wholesale/submissions', { data: answer })
    return sent.status()
  } finally {
    await stockist.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-097 — FRM-01 */
async function expectEveryRoadWritesTheSameOrder(page: Page, url: string): Promise<void> {
  const refs = ['BC-7120', 'BC-7121', 'BC-7122', 'BC-7123']
  // Every form takes ten answers a minute from one address: wait out the
  // answers this file sent in the minute before, if they reach it
  const recent = answeredAt.filter((at) => Date.now() - at < 61_000)
  if (recent.length >= 10) {
    await new Promise((resolve) => setTimeout(resolve, 61_000 - (Date.now() - Math.min(...recent))))
  }
  try {
    // A buyer answers the order form, and a stockist's CSV brings two wholesale lines
    const answered = await fetch(`${url}/api/forms/order/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        order_ref: 'BC-7120',
        customer_email: 'mila.novak@example.com',
        items: 2,
        channel: 'Web shop',
      }),
    })
    expect(answered.status).toBe(201)
    answeredAt.push(Date.now())
    const imported = await fetch(`${url}/api/automations/import-orders/webhook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WEBHOOK_TOKEN}`, 'Content-Type': 'text/csv' },
      body: 'ref,email,total,items,channel\nBC-7121,buyer@carnet-bleu.example,50,10,Wholesale\nBC-7122,buyer@grand-bureau.example,1200,240,Wholesale\n',
    })
    expect(imported.status).toBeLessThan(300)

    // The form answer and the small CSV line end as a webhook sale does: received,
    // linked to their buyer, numbered and labelled; the wholesale one followed up by Ari
    const ari = await userIdOf(url, ARI)
    for (const [ref, email, owner] of [
      ['BC-7120', 'mila.novak@example.com', undefined],
      ['BC-7121', 'buyer@carnet-bleu.example', ari],
    ] as const) {
      const order = await completedOrder(page, url, ref)
      expect(order.fields['received_at'], `${ref} received_at`).toBeTruthy()
      expect(Number(order.fields['sequence']), `${ref} sequence`).toBeGreaterThan(0)
      const buyer = (await listRecords(page.request, url, 'buyers')).find(
        (b) => b.fields['email'] === email
      )
      expect(buyer, `${ref} buyer`).toBeDefined()
      expect(JSON.stringify(order.fields['buyer']), `${ref} buyer link`).toContain(
        String(buyer?.id)
      )
      if (owner !== undefined) expect(JSON.stringify(order.fields['owner'])).toContain(owner)
    }

    // A wholesale line of 1,200 euros and a reorder with no total wait for an admin
    expect(
      await sendWholesaleReorder(url, {
        company: 'Papeterie du Port',
        customer_email: 'achats@papeterie-du-port.example',
        order_ref: 'BC-7123',
        items: 40,
        channel: 'Wholesale',
      })
    ).toBe(201)
    const large = await approvalFor(page, url, 'BC-7122')
    const unpriced = await approvalFor(page, url, 'BC-7123')

    // While they wait they read Awaiting approval, and To pack does not list them
    for (const ref of ['BC-7122', 'BC-7123']) {
      expect((await orderCalled(page, url, ref))?.fields['status'], ref).toBe('Awaiting approval')
    }
    const toPack = await listRecords(page.request, url, 'orders', '&view=to_pack')
    expect(toPack.map((r) => r.fields['order_ref'])).not.toContain('BC-7122')
    expect(toPack.map((r) => r.fields['order_ref'])).not.toContain('BC-7123')

    // Taken, the first is completed; turned down, the second goes to the trash
    const taken = await page.request.post(
      `${url}/api/automations/runs/${large.runId}/approvals/${large.approvalId}/approve`
    )
    expect(taken.status()).toBeLessThan(300)
    const completed = await completedOrder(page, url, 'BC-7122')
    expect(String(completed.fields['packing_label'])).toContain('BC-7122')
    // Taken, it is a New order, to pack like any other
    expect(completed.fields['status']).toBe('New')
    expect(
      (await listRecords(page.request, url, 'orders', '&view=to_pack')).map(
        (r) => r.fields['order_ref']
      )
    ).toContain('BC-7122')
    const turnedDown = await page.request.post(
      `${url}/api/automations/runs/${unpriced.runId}/approvals/${unpriced.approvalId}/reject`
    )
    expect(turnedDown.status()).toBeLessThan(300)
    await expect
      .poll(async () => (await orderCalled(page, url, 'BC-7123'))?.id, { timeout: 30_000 })
      .toBeUndefined()
    // The trash answers ten records a page by default, and this file trashes more than ten
    // orders before this step runs: read a page wide enough to hold them all
    const trash = (await (
      await page.request.get(`${url}/api/tables/orders/trash?limit=100`)
    ).json()) as {
      readonly records: readonly RecordRow[]
    }
    expect(trash.records.some((r) => r.fields['order_ref'] === 'BC-7123')).toBe(true)
  } finally {
    for (const ref of refs) await removeOrders(page.request, url, ref)
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-005: Forms that start a workflow', () => {
  const app = useSeededTemplate({ WHOLESALE_FORM_PASSWORD })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-019: FRM-01 · the template adds a public Order form at /forms/order whose answer becomes a New order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the order form bound to orders
      // WHEN: a buyer with no account sends it
      // THEN: a New order for that buyer is in Orders
      await expectOrderFormWritesAnOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-020: FRM-02 · the template lets a buyer attach a purchase order, as a file, to the order form',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the order form carries a file question
      // WHEN: a buyer picks a PDF for it
      // THEN: the file question takes it and names it
      const anonymous = await (await browser.newContext()).newPage()
      await expectPurchaseOrderUpload(anonymous, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-021: FRM-03 · the template lets a link prefill the order form, the channel read from the address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the order form declares its channel prefill
      // WHEN: a buyer follows a link carrying channel=Wholesale
      // THEN: the form opens with Wholesale chosen
      const anonymous = await (await browser.newContext()).newPage()
      await expectChannelPrefilled(anonymous, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-022: FRM-04 · the template asks for a company name on the order form only when the channel is Wholesale',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the company question shows on a condition
      // WHEN: a buyer switches the channel to Wholesale, then back
      // THEN: the company question appears, then goes again
      const anonymous = await (await browser.newContext()).newPage()
      await expectCompanyAskedOfWholesale(anonymous, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-023: FRM-05 · the order form takes ten answers a minute from one address, as every form does, and refuses the eleventh',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's order form, which carries the limit every form carries
      // WHEN: eleven answers are sent from one address within the minute
      // THEN: the first ten are taken, the eleventh is answered 429
      await expectOrderFormLimitsOneAddress(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-097: FRM-01 · an order from the order form, a CSV or the wholesale form ends as a webhook sale does: received, linked to its buyer, numbered, labelled and, wholesale, followed up, a large or unpriced wholesale one held for an admin, marked Awaiting approval and out of To pack while it waits, New once taken, in the trash once turned down',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the order form, the import-orders webhook and the wholesale form behind its password
      // WHEN: a Web shop answer, a CSV of a 50 euro and a 1,200 euro Wholesale line, and a wholesale reorder with no total arrive, then Lou takes the 1,200 euro order and turns the reorder down
      // THEN: the answer and the 50 euro line carry received_at, buyer, sequence and packing_label, the line Ari as owner; the two others wait in complete-order reading Awaiting approval and out of the To pack view, the taken one is completed, New and to pack, and the turned-down one is in the trash
      await expectEveryRoadWritesTheSameOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-FRM-REGRESSION: a buyer orders through the form, and the form guards itself',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()
      const anonymous = await (await browser.newContext()).newPage()

      await test.step('APP-TEMPLATE-AUTOMATIONS-019: the order form writes an order', async () => {
        await expectOrderFormWritesAnOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-097: every road writes the same order', async () => {
        await expectEveryRoadWritesTheSameOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-020: a purchase order attached', async () => {
        await expectPurchaseOrderUpload(anonymous, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-021: the channel prefilled', async () => {
        await expectChannelPrefilled(anonymous, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-022: the company asked of wholesale', async () => {
        await expectCompanyAskedOfWholesale(anonymous, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-023: the spam limit', async () => {
        await expectOrderFormLimitsOneAddress(page, url)
      })
    }
  )
})
