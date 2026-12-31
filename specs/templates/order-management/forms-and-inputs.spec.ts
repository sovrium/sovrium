/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  JO,
  ROSA,
  THEO,
  apiAs,
  latestRun,
  linkedId,
  listRecords,
  openOrder,
  recordBy,
  signIn,
  useSeededTemplate,
  withdrawRefund,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: forms and inputs (area FRM)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-005)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, FRM-01 to FRM-05
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-029 — FRM-01 */
async function expectRefundFormValidated(page: Page, url: string): Promise<void> {
  // The refund form under an order asks for the amount and the reason
  await signIn(page, url, THEO)
  const drawer = await openOrder(page, url, 'AP-1042')
  const refunds = drawer.getByRole('region', { name: 'Refund requests' })
  await refunds.getByRole('button', { name: 'New record' }).click()
  await expect(refunds.getByRole('textbox', { name: 'Amount' })).toBeVisible()
  await expect(refunds.getByRole('textbox', { name: 'Reason' })).toBeVisible()

  // A request without a reason, or without an amount, is refused
  const theo = await apiAs(url, THEO)
  const order = await recordBy(theo, 'orders', ['reference', 'AP-1042'])
  const before = (await listRecords(theo, 'refunds')).length
  const noReason = await theo.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, amount: 40 } },
  })
  expect(noReason.status()).toBe(400)
  const noAmount = await theo.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, reason: 'Scratched top' } },
  })
  expect(noAmount.status()).toBe(400)
  expect(await listRecords(theo, 'refunds')).toHaveLength(before)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-030 — FRM-02 */
async function expectSettingsInputs(page: Page, url: string): Promise<void> {
  await signIn(page, url, ROSA)
  await page.goto(`${url}/settings`)
  await page.getByRole('list', { name: 'Settings' }).getByText('Alder & Pine Supply').click()
  const drawer = page.getByRole('dialog').last()
  // A text, an email and an amount, each entered as its kind
  await expect(drawer.locator('[name="company_name"]')).toHaveValue('Alder & Pine Supply')
  await expect(drawer.locator('[name="support_email"]')).toHaveAttribute('type', 'email')
  await expect(drawer.locator('[name="refund_threshold"]')).toHaveValue(/200/)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-031 — FRM-04 */
async function expectCustomerWizard(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  const response = await page.goto(`${url}/customers/new`)
  expect(response?.status()).toBe(200)
  // Three steps: the company, its billing, its plan
  await expect(page.getByText(/step 1 of 3/i).first()).toBeVisible()
  await page.locator('[name="name"]').fill('Juniper Lofts')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText(/step 2 of 3/i).first()).toBeVisible()
}

/** The second order of Jo's company, which the criterion files itself: the demo gives it one. */
const SECOND_ORDER = 'AP-9032'

/** APP-TEMPLATE-ORDER-MANAGEMENT-032 — FRM-05 */
async function expectReturnRequestFiled(page: Page, url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const fjord = await recordBy(rosa, 'customers', ['name', 'Fjord Hotel Group'])
  const made = await rosa.post('/api/tables/orders/records', {
    data: {
      fields: {
        reference: SECOND_ORDER,
        customer: fjord.id,
        total: 740,
        status: 'Shipped',
        placed_at: new Date().toISOString(),
      },
    },
  })
  expect(made.status(), await made.text()).toBe(201)
  const second = ((await made.json()) as { id: string | number }).id
  try {
    await expectReturnRequestOnHerOrders(page, url)
  } finally {
    await rosa.delete(`/api/tables/orders/records/${second}`)
  }
}

/** Jo of Fjord Hotel Group asks for a return on each of her company's two orders, and on no other's. */
async function expectReturnRequestOnHerOrders(page: Page, url: string): Promise<void> {
  const reason = 'Two chair legs split on arrival, photos sent to support'
  const stranger = 'A return asked on an order of another company'
  const rosa = await apiAs(url, ROSA)
  const fjord = await recordBy(rosa, 'customers', ['name', 'Fjord Hotel Group'])
  const orders = await listRecords(rosa, 'orders')
  const hers = orders.filter((o) => linkedId(o.fields['customer']) === String(fjord.id))
  const own = await recordBy(rosa, 'orders', ['reference', 'AP-1049'])
  const another = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  expect(hers.map((o) => o.fields['reference']).sort()).toEqual(['AP-1049', SECOND_ORDER])
  // Signed out, the form sends the visitor to sign in: a reference is easy to guess
  const signedOut = await fetch(`${url}/forms/return-request`, { redirect: 'manual' })
  expect([302, 303, 307]).toContain(signedOut.status)
  expect(signedOut.headers.get('location') ?? '').toContain('/sign-in')
  // Signed in, Jo chooses the order among her company's own, and says what went wrong and how much
  await signIn(page, url, JO)
  expect((await page.goto(`${url}/forms/return-request`))?.status()).toBe(200)
  const choice = page.getByRole('combobox', { name: /order reference/i })
  await expect(choice).toBeVisible()
  await expect(page.getByRole('textbox', { name: /what went wrong/i })).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: /amount/i })).toBeVisible()
  await choice.click()
  const offered = page.getByRole('option')
  await expect(offered).toHaveCount(hers.length)
  for (const order of hers) {
    await expect(offered.filter({ hasText: String(order.fields['reference']) })).toHaveCount(1)
  }
  await expect(offered.filter({ hasText: 'AP-1042' })).toHaveCount(0)
  // She sends one from the page, on that second order, and the form gives way to Request sent, so it
  // cannot be sent again as it stands
  const fromPage = 'The bench cushion faded within a week'
  const secondOrder = await recordBy(rosa, 'orders', ['reference', SECOND_ORDER])
  const secondBefore = String(secondOrder.fields['status'])
  await offered.filter({ hasText: SECOND_ORDER }).click()
  await page.getByRole('textbox', { name: /your email/i }).fill(JO)
  await page.getByRole('spinbutton', { name: /amount/i }).fill('40')
  await page.getByRole('textbox', { name: /what went wrong/i }).fill(fromPage)
  await page.getByRole('button', { name: 'Send my request' }).click()
  await expect(page.getByText('Request sent').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send my request' })).toHaveCount(0)

  const jo = await apiAs(url, JO)
  const send = (order: string | number, why: string) =>
    jo.post('/api/forms/return-request/submissions', {
      data: { for_order: order, contact_email: JO, amount: 85, reason: why },
    })
  const filedFor = async (why: string) =>
    (await listRecords(rosa, 'refunds')).filter((r) => r.fields['reason'] === why)
  await expect.poll(async () => (await filedFor(fromPage)).length).toBe(1)
  const sentFromPage = (await filedFor(fromPage))[0]
  if (sentFromPage !== undefined) {
    expect(linkedId(sentFromPage.fields['for_order'])).toBe(String(secondOrder.id))
    await withdrawRefund(
      url,
      { id: sentFromPage.id, reason: fromPage, order: SECOND_ORDER },
      secondBefore
    )
  }
  // On an order of another company, AP-1042, she is refused, as if the order did not exist,
  // and nothing is filed or acknowledged
  const refused = await send(another.id, stranger)
  expect(refused.status()).toBe(400)
  const answer = (await refused.json()) as {
    fieldErrors?: readonly { name: string; message: string }[]
  }
  expect(answer.fieldErrors?.map((e) => e.name)).toEqual(['for_order'])
  expect(await filedFor(stranger)).toHaveLength(0)
  // On an order of her own company, AP-1049, it files a refund request on that order
  const accepted = await send(own.id, reason)
  expect(accepted.status(), await accepted.text()).toBe(201)
  await expect.poll(async () => (await filedFor(reason)).length).toBe(1)
  const filed = (await filedFor(reason))[0]
  try {
    expect(linkedId(filed?.fields['for_order'])).toBe(String(own.id))
    expect(Number(filed?.fields['amount'])).toBe(85)
    expect(filed?.fields['contact_email']).toBe(JO)
    // Sent a second time as it stands, the same request is folded into the first: one request,
    // and nothing more is asked
    const again = await send(own.id, reason)
    expect(again.status(), await again.text()).toBe(201)
    const duplicate = ((await again.json()) as { linkedRecordId?: string | number }).linkedRecordId
    expect(duplicate).toBeDefined()
    await expect
      .poll(
        async () => (await rosa.get(`/api/tables/refunds/records/${String(duplicate)}`)).status(),
        { timeout: 30_000 }
      )
      .toBe(404)
    expect(await filedFor(reason)).toHaveLength(1)
    // and the receipt she is sent names her reason, the refused request having started nothing
    const receipt = await latestRun(url, 'return-request')
    expect(receipt).toContain(reason)
    expect(receipt).not.toContain(stranger)
    expect(await filedFor(stranger)).toHaveLength(0)
  } finally {
    if (filed !== undefined) {
      await withdrawRefund(url, { id: filed.id, reason, order: 'AP-1049' }, 'Paid')
    }
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-005: Forms and inputs', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-029: FRM-01 · the refund form under an order asks for an amount and a reason, and a request missing either is refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on order AP-1042
      // WHEN: he opens its refund form, then files a request without a reason and one without an amount
      // THEN: the form asks for both, and neither incomplete request is written
      await expectRefundFormValidated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-030: FRM-02 · the settings drawer edits the company name, the support email and the threshold, each as its kind',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Rosa on Settings
      // WHEN: she opens the settings row
      // THEN: a text field, an email field and an amount field hold the seeded values
      await expectSettingsInputs(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-031: FRM-04 · the template adds a New customer wizard at /customers/new, in three steps',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /customers/new as a multi-step form
      // WHEN: Theo fills the first step and goes on
      // THEN: step 2 of 3 follows
      await expectCustomerWizard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-032: FRM-05 · the Return request form sends a visitor to sign in, offers a contact her own company orders only, files her request on one of them once and says it is sent, and refuses another company order, filing nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jo, contact of Fjord Hotel Group, whose company has AP-1049 and a second order filed here, and the return-request form
      // WHEN: a visitor opens it signed out, then Jo sends one on the second order from the page, and files on AP-1042, then twice on AP-1049
      // THEN: the visitor is sent to sign in, the choice lists Fjord's orders only, the page gives way to Request sent,
      // AP-1042 is refused with 400 naming the order and files nothing, and AP-1049 files one refund request with her
      // email and a receipt naming her reason, its second sending folded into it
      await expectReturnRequestFiled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-FRM-REGRESSION: the forms the template ships validate and edit as declared',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-029: the refund form', async () => {
        await expectRefundFormValidated(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-030: the settings inputs', async () => {
        await expectSettingsInputs(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-031: the template adds a New customer wizard at /customers/new, in three steps', async () => {
        await expectCustomerWizard(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-032: the Return request form sends a visitor to sign in, offers a contact her own company orders only, files her request on one of them once and says it is sent, and refuses another company order, filing nothing', async () => {
        await expectReturnRequestFiled(page, app.url())
      })
    }
  )
})
