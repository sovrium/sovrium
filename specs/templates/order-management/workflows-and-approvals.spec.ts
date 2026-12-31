/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AUTOMATION_ACCOUNT,
  JO,
  MIA,
  ROSA,
  THEO,
  acceptInvitation,
  apiAs,
  approvalFor,
  emailTo,
  fileRefund,
  latestRun,
  linkedId,
  listRecords,
  orderActions,
  pendingFor,
  recordBy,
  runFromShell,
  runRead,
  scaffoldTemplate,
  signIn,
  useSeededTemplate,
  withBootedCopy,
  withdrawRefund,
  workflows,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: workflows and approvals (area AUT)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-006)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, AUT-01 to AUT-16
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 *
 * The app boots with the shared Mailpit as its SMTP server, so the email
 * criterion can read what the workflow sends. Every criterion that files a
 * refund request withdraws it afterwards and puts its order's status back.
 */

const mailpit = new MailpitHelper()
const ai = new AiTestHelper()

/** Change the settings row's refund threshold, as an admin does on Settings. */
async function setThreshold(url: string, amount: number): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const [settings] = await listRecords(rosa, 'settings')
  if (settings === undefined) throw new Error('no settings row')
  const patched = await rosa.patch(`/api/tables/settings/records/${settings.id}`, {
    data: { fields: { refund_threshold: amount } },
  })
  expect(patched.status()).toBe(200)
}

interface RunRow {
  readonly id: string
  readonly automationName: string
  readonly status: string
}

async function runs(url: string): Promise<readonly RunRow[]> {
  const response = await (await apiAs(url, ROSA)).get('/api/admin/automations/runs')
  const body = (await response.json()) as { items?: readonly RunRow[]; runs?: readonly RunRow[] }
  return body.items ?? body.runs ?? []
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-033 — AUT-05 */
async function expectDecidedRequestAsksNobody(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1032'])
  const settled = 'Settled by phone before it was filed'
  const pending = 'Chair arrived with a cracked seat'
  // An admin files a request already decided, and finance one that waits for ops
  const created = await rosa.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, amount: 30, reason: settled, decision: 'Approved' } },
  })
  expect(created.status()).toBe(201)
  const settledId = ((await created.json()) as { id: string | number }).id
  const pendingId = await fileRefund(url, MIA, { order: 'AP-1032', amount: 60, reason: pending })
  try {
    // The waiting one is asked of Theo; the decided one is asked of nobody
    await approvalFor(url, THEO, pending)
    expect((await pendingFor(url, ROSA)).some((a) => a.message.includes(settled))).toBe(false)
    // Rejected, the request leaves its order as it was: only the approved path marks it
    const approval = await approvalFor(url, THEO, pending)
    await (
      await apiAs(url, THEO)
    ).post(`/api/automations/runs/${approval.runId}/approvals/${approval.approvalId}/reject`)
    await expect
      .poll(async () => (await recordBy(rosa, 'refunds', ['reason', pending])).fields['decision'])
      .toBe('Rejected')
    expect((await recordBy(rosa, 'orders', ['reference', 'AP-1032'])).fields['status']).toBe(
      'Shipped'
    )
  } finally {
    await rosa.delete(`/api/tables/refunds/records/${settledId}`)
    await withdrawRefund(url, { id: pendingId, reason: pending, order: 'AP-1032' }, 'Shipped')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-034 — AUT-07 */
async function expectWorkflowReadsSettingsAndOrder(url: string): Promise<void> {
  const reason = 'Two drawers jammed on the sideboard'
  // With the threshold raised to 500, a request of 450 that finance files is for ops
  await setThreshold(url, 500)
  const id = await fileRefund(url, MIA, { order: 'AP-1042', amount: 450, reason })
  try {
    const approval = await approvalFor(url, THEO, reason)
    // The request names the order the workflow read
    expect(approval.message).toContain('Refund of 450 EUR on AP-1042')
  } finally {
    await setThreshold(url, 200)
    await withdrawRefund(url, { id, reason, order: 'AP-1042' }, 'Shipped')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-035 — AUT-10 */
async function expectAdminDecidesTheLargeOne(url: string): Promise<void> {
  const reason = 'Table top split along the grain'
  const id = await fileRefund(url, THEO, { order: 'AP-1042', amount: 450, reason })
  try {
    // Above the threshold, the request waits for Rosa and not for Theo
    const approval = await approvalFor(url, ROSA, reason)
    expect((await pendingFor(url, THEO)).some((a) => a.message.includes(reason))).toBe(false)
    const rosa = await apiAs(url, ROSA)
    const approved = await rosa.post(
      `/api/automations/runs/${approval.runId}/approvals/${approval.approvalId}/approve`
    )
    expect(approved.ok()).toBe(true)
    // Her decision is written on the request, and the order is marked refunded
    await expect
      .poll(async () => (await recordBy(rosa, 'refunds', ['reason', reason])).fields['decision'], {
        timeout: 30_000,
      })
      .toBe('Approved')
    const decided = await recordBy(rosa, 'refunds', ['reason', reason])
    expect(decided.fields['decided_by']).toBeTruthy()
    await expect
      .poll(async () => (await recordBy(rosa, 'orders', ['reference', 'AP-1042'])).fields['status'])
      .toBe('Refunded')
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1042' }, 'Shipped')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-036 — AUT-11 */
async function expectRunHistory(page: Page, url: string): Promise<void> {
  const reason = 'Wrong finish delivered on two stools'
  const id = await fileRefund(url, THEO, { order: 'AP-1032', amount: 80, reason })
  try {
    await expect
      .poll(async () =>
        (await runs(url)).some(
          (r) => r.automationName === 'refund-approval' && r.status === 'waiting-approval'
        )
      )
      .toBe(true)
    // The Workflows page shows the approval switched on, and Run history its run
    await signIn(page, url, ROSA)
    await page.goto(`${url}/workflows`)
    // The row of Refund approval itself, not Refund approval failed
    const workflowsTable = page.getByRole('table', { name: 'Workflows' })
    await expect(
      workflowsTable.getByRole('row').filter({
        has: page.getByRole('cell', { name: 'Refund approval', exact: true }),
      })
    ).toContainText('On')
    await page.goto(`${url}/runs`)
    const row = page
      .getByRole('table', { name: 'Runs' })
      .getByRole('row')
      .filter({ hasText: 'Waiting for approval' })
      .first()
    await expect(row).toContainText('Refund approval')
    // A run opens step by step in the console
    await row.click()
    await expect(page).toHaveURL(/\/_admin\/runs\//)
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1032' }, 'Shipped')
  }
}

/** The bearer the shop's storefront sends Order intake, set at boot as the operator would. */
const ORDER_INTAKE_TOKEN = 'storefront-order-intake-token-2026'

/** APP-TEMPLATE-ORDER-MANAGEMENT-037 — AUT-01 */
async function expectStaleOrdersListed(url: string, dataDir: string): Promise<void> {
  // The check is scheduled, every morning
  const stale = (await workflows(url)).find((w) => w.name === 'stale-orders')
  expect(stale?.trigger).toBe('cron')
  expect(stale?.state).toBe('active')
  // A run lists the orders still Paid three days after they were placed, and none other
  // The run compares placed_at < now - 3 days at its own instant: an order placed on the
  // boundary while the run starts is judged by neither check
  const rosa = await apiAs(url, ROSA)
  const threeDays = 3 * 24 * 60 * 60 * 1000
  const before = Date.now() - threeDays
  const orders = await listRecords(rosa, 'orders')
  const run = await runRead(url, await runFromShell(dataDir, 'stale-orders'))
  const after = Date.now() - threeDays
  const placed = (o: (typeof orders)[number]): number => Date.parse(String(o.fields['placed_at']))
  const late = orders.filter((o) => o.fields['status'] === 'Paid' && placed(o) < before)
  expect(late.length).toBeGreaterThan(0)
  expect(run).toContain('"completed"')
  for (const order of late) expect(run).toContain(String(order.fields['reference']))
  const fresh = orders.filter((o) => o.fields['status'] !== 'Paid' || placed(o) >= after)
  for (const order of fresh) expect(run).not.toContain(`"${String(order.fields['reference'])}"`)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-038 — AUT-02 */
async function expectOrderIntakeWebhook(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])
  const send = (body: Record<string, unknown>, token?: string) =>
    fetch(`${url}/api/automations/order-intake/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    })
  // The storefront names the customer as it is written in Customers
  const order = { customer: 'Alder & Pine Studio', total: 640, reference: 'AP-2001' }
  // Without the storefront's token, or with another, nothing is filed
  expect((await send(order)).status).toBe(401)
  expect((await send(order, 'not-the-storefront')).status).toBe(401)
  // An order with no customer is refused with the reason
  const incomplete = await send({ total: 640, reference: 'AP-2002' }, ORDER_INTAKE_TOKEN)
  expect(incomplete.status).toBe(422)
  expect(await incomplete.text()).toMatch(/customer/i)
  expect((await listRecords(rosa, 'orders')).some((o) => o.fields['reference'] === 'AP-2002')).toBe(
    false
  )
  // A whole order is filed, and the answer names its reference
  const filed = await send(order, ORDER_INTAKE_TOKEN)
  try {
    expect(filed.status).toBe(200)
    expect(await filed.text()).toContain('AP-2001')
    const stored = await recordBy(rosa, 'orders', ['reference', 'AP-2001'])
    expect(linkedId(stored.fields['customer'])).toBe(String(studio.id))
  } finally {
    for (const added of (await listRecords(rosa, 'orders')).filter(
      (o) => o.fields['reference'] === 'AP-2001'
    )) {
      await rosa.delete(`/api/tables/orders/records/${added.id}`)
    }
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-039 — AUT-03 */
async function expectWelcomeOnInvitation(url: string): Promise<void> {
  const since = Date.now()
  const invitee = `lena.berg.${Date.now().toString(36)}@alderpine.example`
  const rosa = await apiAs(url, ROSA)
  // Rosa invites a new teammate, who accepts and sets a password
  const invited = await rosa.post('/api/auth/admin/invite-user', {
    data: { email: invitee, name: 'Lena Berg', role: 'ops' },
  })
  expect(invited.status(), await invited.text()).toBeLessThan(300)
  await acceptInvitation(mailpit, url, invitee, since)
  // Accepting starts Welcome, whose run names her, and she is sent its first steps
  const run = await latestRun(url, 'welcome')
  expect(run).toContain('invitationAccepted')
  expect(run).toContain(invitee)
  const welcome = await emailTo(mailpit, invitee, Date.now() - 60_000)
  expect(welcome.Subject).toMatch(/welcome/i)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-041 — AUT-06 */
async function expectMonthlyStatementsLoop(url: string, dataDir: string): Promise<void> {
  const statements = (await workflows(url)).find((w) => w.name === 'monthly-statements')
  expect(statements?.trigger).toBe('cron')
  const rosa = await apiAs(url, ROSA)
  const customers = await listRecords(rosa, 'customers')
  const before = await listRecords(rosa, 'statements')
  // A run loops over the six customers and writes one statement each
  const run = await runRead(url, await runFromShell(dataDir, 'monthly-statements'))
  expect(run).toContain('"completed"')
  const written = (await listRecords(rosa, 'statements')).filter(
    (s) => !before.some((b) => b.id === s.id)
  )
  try {
    expect(written).toHaveLength(customers.length)
    expect(new Set(written.map((s) => linkedId(s.fields['customer']))).size).toBe(customers.length)
  } finally {
    for (const statement of written) {
      await rosa.delete(`/api/tables/statements/records/${statement.id}`)
    }
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-042 — AUT-08 */
async function expectMarkRefundedSubworkflow(url: string): Promise<void> {
  const reason = 'Mirror cracked in the crate'
  // Mia files it and Theo approves it: nobody decides a request of her own
  const id = await fileRefund(url, MIA, { order: 'AP-1032', amount: 60, reason })
  try {
    const approval = await approvalFor(url, THEO, reason)
    await (
      await apiAs(url, THEO)
    ).post(`/api/automations/runs/${approval.runId}/approvals/${approval.approvalId}/approve`)
    // The approval runs Mark order refunded, whose own run marks the order Refunded
    const run = await latestRun(url, 'mark-order-refunded')
    expect(run).toContain('AP-1032')
    const rosa = await apiAs(url, ROSA)
    await expect
      .poll(async () => (await recordBy(rosa, 'orders', ['reference', 'AP-1032'])).fields['status'])
      .toBe('Refunded')
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1032' }, 'Shipped')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-043 — AUT-09 */
async function expectApprovalRetriedThenHandled(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const read = async (name: string): Promise<Record<string, unknown>> =>
      Bun.YAML.parse(
        await readFile(join(scaffold.dir, 'config', 'automations', `${name}.yaml`), 'utf8')
      ) as Record<string, unknown>
    // A failing run of the refund approval is tried three times
    const approval = (await read('refund-approval')) as { retry?: { maxAttempts?: number } }
    expect(approval.retry?.maxAttempts).toBe(3)
    // and once it gives up, Refund approval failed takes it, as its error handler
    const handler = (await read('refund-failed')) as {
      trigger?: { type?: string; automations?: readonly string[] }
      enabled?: boolean
    }
    expect(handler.trigger?.type).toBe('automation-failure')
    expect(handler.trigger?.automations).toContain('refund-approval')
    expect(handler.enabled).toBe(true)
  } finally {
    await scaffold.cleanup()
  }
}

/** The reason of the return request 045 files as Jo, so it finds its own run and refund. */
const RETURN_REASON = 'A lamp delivered without its shade, asked back from the portal'

/** APP-TEMPLATE-ORDER-MANAGEMENT-045 — AUT-13 */
async function expectAutomationAccountActs(url: string, dataDir: string): Promise<void> {
  // The automation account is one of the people, and the scheduled workflow acts as it
  const response = await (await apiAs(url, ROSA)).get('/api/admin/users')
  const body = (await response.json()) as { users: readonly { id: string; email: string }[] }
  const account = body.users.find((u) => u.email === AUTOMATION_ACCOUNT)
  expect(account).toBeDefined()
  const rosa = await apiAs(url, ROSA)
  const before = await listRecords(rosa, 'statements')
  const run = await runRead(url, await runFromShell(dataDir, 'monthly-statements'))
  const written = (await listRecords(rosa, 'statements')).filter(
    (s) => !before.some((b) => b.id === s.id)
  )
  try {
    expect(run).toContain('actedAs')
    expect(run).toContain(AUTOMATION_ACCOUNT)
    // The storefront's webhook acts as the same account
    const filed = await fetch(`${url}/api/automations/order-intake/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${ORDER_INTAKE_TOKEN}`,
      },
      body: JSON.stringify({ customer: 'Birchline Interiors', total: 210, reference: 'AP-2101' }),
    })
    expect(filed.status).toBe(200)
    const webhookRun = await latestRun(url, 'order-intake')
    expect(webhookRun).toContain('actedAs')
    expect(webhookRun).toContain(AUTOMATION_ACCOUNT)
    // and so does a workflow started from the app: Jo's return request from the portal
    const ap1049 = await recordBy(rosa, 'orders', ['reference', 'AP-1049'])
    const returned = await (
      await apiAs(url, JO)
    ).post('/api/forms/return-request/submissions', {
      data: { for_order: ap1049.id, contact_email: JO, amount: 20, reason: RETURN_REASON },
    })
    expect(returned.status(), await returned.text()).toBeLessThan(300)
    const returnRun = await latestRun(url, 'return-request')
    expect(returnRun).toContain(RETURN_REASON)
    expect(returnRun).toContain('actedAs')
    expect(returnRun).toContain(AUTOMATION_ACCOUNT)
    // and what it writes is signed by that account
    expect(written.length).toBeGreaterThan(0)
    expect(JSON.stringify(written[0])).toContain(String(account?.id))
  } finally {
    for (const statement of written) {
      await rosa.delete(`/api/tables/statements/records/${statement.id}`)
    }
    for (const added of (await listRecords(rosa, 'orders')).filter(
      (o) => o.fields['reference'] === 'AP-2101'
    )) {
      await rosa.delete(`/api/tables/orders/records/${added.id}`)
    }
    for (const filed of (await listRecords(rosa, 'refunds')).filter(
      (r) => r.fields['reason'] === RETURN_REASON
    )) {
      await withdrawRefund(url, { id: filed.id, reason: RETURN_REASON, order: 'AP-1049' }, 'Paid')
    }
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-046 — AUT-14 */
async function expectInvoiceMade(page: Page, url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1042'])
  await signIn(page, url, THEO)
  try {
    // Make invoice, in the order's row menu, writes the order as a PDF into its Invoice field
    await (
      await orderActions(page, url, 'AP-1042')
    )
      .getByRole('menuitem', { name: 'Make invoice' })
      .click()
    await expect
      .poll(
        async () => (await recordBy(rosa, 'orders', ['reference', 'AP-1042'])).fields['invoice'],
        {
          timeout: 30_000,
        }
      )
      .toBeTruthy()
    const invoice = (await recordBy(rosa, 'orders', ['reference', 'AP-1042'])).fields['invoice']
    const key = typeof invoice === 'string' ? invoice : String((invoice as { key: unknown }).key)
    expect(key).toMatch(/AP-1042.*\.pdf$/)
    // which is a PDF the documents bucket serves
    const served = await rosa.get(`/api/buckets/documents/files/${key}`)
    expect(served.status()).toBe(200)
    expect(
      Buffer.from(await served.body())
        .subarray(0, 5)
        .toString()
    ).toBe('%PDF-')
  } finally {
    await rosa.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { invoice: null } },
    })
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-047 — AUT-15 */
async function expectReminderWaits(url: string): Promise<void> {
  const reason = 'Drawer runners missing from the box'
  const id = await fileRefund(url, THEO, { order: 'AP-1044', amount: 40, reason })
  try {
    // Refund reminder starts on the request and waits two days before reminding anyone
    const rosa = await apiAs(url, ROSA)
    // The runs are answered as an array, newest first (or wrapped as { runs })
    const reminderRuns = async (): Promise<readonly { id: string; status: string }[]> => {
      const body = (await (await rosa.get('/api/automations/refund-reminder/runs')).json()) as
        | readonly { id: string; status: string }[]
        | { runs?: readonly { id: string; status: string }[] }
      return Array.isArray(body)
        ? body
        : ((body as { runs?: readonly { id: string; status: string }[] }).runs ?? [])
    }
    await expect
      .poll(async () => (await reminderRuns()).map((run) => run.status))
      .toContainEqual(expect.stringMatching(/waiting|paused|delayed/))
    const run = await runRead(url, (await reminderRuns())[0]?.id ?? '')
    // The wait ends two days after the request was filed
    const resume = /"(?:resumeAt|resumesAt|until)"\s*:\s*"([^"]+)"/.exec(run)?.[1]
    expect(resume).toBeDefined()
    const hours = (Date.parse(resume ?? '') - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(47)
    expect(hours).toBeLessThan(49)
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1044' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-040 — AUT-04 */
async function expectAmountRoundedByCode(url: string): Promise<void> {
  const reason = 'Lamp shade dented in transit'
  // Filed by finance, so ops decide it
  const id = await fileRefund(url, MIA, { order: 'AP-1044', amount: 150.6, reason })
  try {
    const approval = await approvalFor(url, THEO, reason)
    // The code step rounds the amount to whole euros before asking
    expect(approval.message).toContain('Refund of 151 EUR')
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1044' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-044 — AUT-12 */
async function expectCustomerEmailedOnApproval(url: string): Promise<void> {
  const since = Date.now()
  const reason = 'Bench delivered with the wrong legs'
  const id = await fileRefund(url, THEO, { order: 'AP-1042', amount: 120, reason })
  try {
    const approval = await approvalFor(url, ROSA, reason)
    await (
      await apiAs(url, ROSA)
    ).post(`/api/automations/runs/${approval.runId}/approvals/${approval.approvalId}/approve`)
    // The customer's billing address is told its refund was approved
    const email = await emailTo(mailpit, 'billing@alderstudio.example', since)
    expect(email.Subject).toMatch(/refund/i)
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1042' }, 'Shipped')
  }
}

/** The email Mailpit holds for `address` since `since` whose subject reads `subject`. */
async function emailWithSubject(address: string, since: number, subject: string) {
  const match = async () =>
    (await mailpit.searchMessages(`to:${address}`)).find(
      (email) => Date.parse(email.Created) >= since - 1000 && email.Subject === subject
    )
  await expect.poll(async () => (await match()) !== undefined, { timeout: 30_000 }).toBe(true)
  const found = await match()
  if (found === undefined) throw new Error(`no email "${subject}" to ${address}`)
  return mailpit.getEmailById(found.ID)
}

/** The status `reference` holds now, to put it back afterwards. */
async function orderStatusOf(url: string, reference: string): Promise<string> {
  return String(
    (await recordBy(await apiAs(url, ROSA), 'orders', ['reference', reference])).fields['status']
  )
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-127 — AUT-12 */
async function expectRequesterToldBothOutcomes(url: string): Promise<void> {
  const since = Date.now()
  const approved = { order: 'AP-1049', amount: 450, reason: 'Sofa arm torn on delivery' }
  const rejected = { order: 'AP-1047', amount: 380, reason: 'Sideboard door rubs when it closes' }
  const before = {
    approved: await orderStatusOf(url, approved.order),
    rejected: await orderStatusOf(url, rejected.order),
  }
  // Theo asks for both; above the threshold, finance decides them
  const approvedId = await fileRefund(url, THEO, approved)
  const rejectedId = await fileRefund(url, THEO, rejected)
  try {
    const mia = await apiAs(url, MIA)
    const first = await approvalFor(url, MIA, approved.reason)
    expect(
      (
        await mia.post(`/api/automations/runs/${first.runId}/approvals/${first.approvalId}/approve`)
      ).ok()
    ).toBe(true)
    const second = await approvalFor(url, MIA, rejected.reason)
    expect(
      (
        await mia.post(
          `/api/automations/runs/${second.runId}/approvals/${second.approvalId}/reject`
        )
      ).ok()
    ).toBe(true)
    // Theo is told each outcome by email, whoever decided it
    const yes = await emailWithSubject(
      THEO,
      since,
      `Your refund request on ${approved.order} is approved`
    )
    expect(yes.Text).toContain(
      `The refund of ${approved.amount} EUR you asked for on order ${approved.order} is approved.`
    )
    const no = await emailWithSubject(
      THEO,
      since,
      `Your refund request on ${rejected.order} is rejected`
    )
    expect(no.Text).toContain(`on order ${rejected.order} is rejected`)
    // and the requests read the decisions he was told
    const rosa = await apiAs(url, ROSA)
    await expect
      .poll(
        async () =>
          (await recordBy(rosa, 'refunds', ['reason', rejected.reason])).fields['decision']
      )
      .toBe('Rejected')
    await expect
      .poll(
        async () =>
          (await recordBy(rosa, 'refunds', ['reason', approved.reason])).fields['decision']
      )
      .toBe('Approved')
  } finally {
    await withdrawRefund(url, { id: approvedId, ...approved }, before.approved)
    await withdrawRefund(url, { id: rejectedId, ...rejected }, before.rejected)
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-128 — AUT-10 */
async function expectNobodyApprovesHerOwn(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const people = (
    (await (await rosa.get('/api/admin/users')).json()) as {
      users: readonly { id: string; email: string }[]
    }
  ).users
  const idOf = (email: string) => people.find((u) => u.email === email)?.id

  // Mia, of finance, asks for 350 EUR, above the threshold so finance decides, and approves it herself
  const own = { order: 'AP-1044', amount: 350, reason: 'Coat stand base cracked in the van' }
  const ownBefore = await orderStatusOf(url, own.order)
  const ownId = await fileRefund(url, MIA, own)
  try {
    const first = await approvalFor(url, MIA, own.reason)
    const approved = await (
      await apiAs(url, MIA)
    ).post(`/api/automations/runs/${first.runId}/approvals/${first.approvalId}/approve`)
    expect(approved.ok()).toBe(true)
    // Her approval is not applied: it is asked again of finance, naming her, and an admin may decide it
    await expect
      .poll(
        async () =>
          (await pendingFor(url, ROSA)).find(
            (a) =>
              a.message.includes(own.reason) &&
              a.message.includes('Mia Kovac asked for it and approved it')
          ) !== undefined,
        { timeout: 30_000 }
      )
      .toBe(true)
    const reask = (await pendingFor(url, ROSA)).find(
      (a) => a.message.includes(own.reason) && a.approvalId !== first.approvalId
    )
    if (reask === undefined) throw new Error('the request was not asked again')
    expect((await pendingFor(url, THEO)).some((a) => a.message.includes(own.reason))).toBe(false)
    const waiting = await recordBy(rosa, 'refunds', ['reason', own.reason])
    expect(waiting.fields['decision']).toBe('Pending')
    expect(await orderStatusOf(url, own.order)).toBe(ownBefore)
    // Rosa decides it: the decision is hers, and the order is refunded
    await rosa.post(`/api/automations/runs/${reask.runId}/approvals/${reask.approvalId}/approve`)
    await expect
      .poll(
        async () => (await recordBy(rosa, 'refunds', ['reason', own.reason])).fields['decision'],
        {
          timeout: 30_000,
        }
      )
      .toBe('Approved')
    const decided = await recordBy(rosa, 'refunds', ['reason', own.reason])
    expect(linkedId(decided.fields['decided_by'])).toBe(String(idOf(ROSA)))
    await expect.poll(() => orderStatusOf(url, own.order), { timeout: 20_000 }).toBe('Refunded')
  } finally {
    await withdrawRefund(url, { id: ownId, ...own }, ownBefore)
  }

  // Rosa, an admin, asks and approves twice: nobody else decided, so it is rejected and she is told
  const since = Date.now()
  const twice = { order: 'AP-1047', amount: 120, reason: 'Lamp base chipped on one corner' }
  const twiceBefore = await orderStatusOf(url, twice.order)
  const twiceId = await fileRefund(url, ROSA, twice)
  try {
    const first = await approvalFor(url, ROSA, twice.reason)
    await rosa.post(`/api/automations/runs/${first.runId}/approvals/${first.approvalId}/approve`)
    await expect
      .poll(
        async () =>
          (await pendingFor(url, ROSA)).some(
            (a) => a.message.includes(twice.reason) && a.approvalId !== first.approvalId
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
    const reask = (await pendingFor(url, ROSA)).find(
      (a) => a.message.includes(twice.reason) && a.approvalId !== first.approvalId
    )
    if (reask === undefined) throw new Error('the request was not asked again')
    await rosa.post(`/api/automations/runs/${reask.runId}/approvals/${reask.approvalId}/approve`)
    await expect
      .poll(
        async () => (await recordBy(rosa, 'refunds', ['reason', twice.reason])).fields['decision'],
        {
          timeout: 30_000,
        }
      )
      .toBe('Rejected')
    expect(await orderStatusOf(url, twice.order)).toBe(twiceBefore)
    const told = await emailWithSubject(
      ROSA,
      since,
      `Your refund request on ${twice.order} is rejected`
    )
    expect(told.Text).toContain('nobody other than you approved it')
  } finally {
    await withdrawRefund(url, { id: twiceId, ...twice }, twiceBefore)
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-048 — AUT-16 */
async function expectReasonSummarised(url: string): Promise<void> {
  const reason = 'The customer says the oak cabinet arrived with a deep scratch along one door'
  await ai.seedResponse('oak cabinet', 'Deep scratch along one cabinet door on arrival.')
  const id = await fileRefund(url, THEO, { order: 'AP-1047', amount: 90, reason })
  try {
    const rosa = await apiAs(url, ROSA)
    // A model writes a one-line summary of the reason on the request
    await expect
      .poll(async () => (await recordBy(rosa, 'refunds', ['reason', reason])).fields['summary'], {
        timeout: 20_000,
      })
      .toBe('Deep scratch along one cabinet door on arrival.')
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1047' }, 'Paid')
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-006: Workflows and approvals', () => {
  const app = useSeededTemplate(() => ({
    ...mailpit.getSmtpEnv('support@alderpine.example', { fromName: 'Alder & Pine Supply' }),
    ORDER_INTAKE_TOKEN,
  }))

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-033: AUT-05 · a request filed already decided asks nobody, and a rejected request leaves its order as it was',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: an approved request filed by Rosa and a pending one filed by Mia on AP-1032
      // WHEN: the workflow runs on each, and Theo rejects the pending one
      // THEN: only the pending one is asked; once rejected, the order is still Shipped
      await expectDecidedRequestAsksNobody(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-034: AUT-07 · the workflow reads the threshold from Settings and the order it is about, naming the order in the request',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the threshold raised to 500 on the settings row
      // WHEN: Mia files 450 on AP-1042
      // THEN: the request is for ops, and reads Refund of 450 EUR on AP-1042
      await expectWorkflowReadsSettingsAndOrder(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-035: AUT-10 · a request above the threshold waits for an admin, whose approval writes Approved on it and marks the order Refunded',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the 200 threshold
      // WHEN: Theo files 450 on AP-1042 and Rosa approves it
      // THEN: it never waited for Theo; it reads Approved with its decider, and the order reads Refunded
      await expectAdminDecidesTheLargeOne(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-036: AUT-11 · Workflows shows the refund approval switched on, and Run history lists its run, which opens step by step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a request filed on AP-1032, waiting
      // WHEN: Rosa opens Workflows, then Run history, and clicks the run
      // THEN: the workflow reads On, the run reads Waiting for approval, and it opens in the console
      await expectRunHistory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-037: AUT-01 · the Stale orders check runs every morning, and its run lists the orders still Paid three days after they were placed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded orders, AP-1044 still Paid four days after it was placed
      // WHEN: the scheduled Stale orders check runs
      // THEN: it is a morning schedule, and its run names each late paid order and no other
      await expectStaleOrdersListed(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-038: AUT-02 · Order intake files an order sent with the storefront token and answers its reference, answers 401 without the token and 422 naming a missing customer',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: ORDER_INTAKE_TOKEN set as the operator would
      // WHEN: the storefront posts with no token, a wrong one, an order with no customer, then a whole order
      // THEN: 401 twice, 422 naming the customer, then 200 naming AP-2001 and the order filed
      await expectOrderIntakeWebhook(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-039: AUT-03 · accepting an invitation starts the Welcome workflow, whose run names the new teammate and emails her the first steps',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Rosa invites Lena Berg as ops
      // WHEN: Lena accepts the invitation and sets a password
      // THEN: a Welcome run names her and its email reaches her
      await expectWelcomeOnInvitation(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-040: AUT-04 · the template adds a code step to the refund approval that rounds the amount to whole euros before asking',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the approval rounds the amount in a code step
      // WHEN: Mia files 150.60 on AP-1044
      // THEN: the request reads Refund of 151 EUR
      await expectAmountRoundedByCode(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-041: AUT-06 · Monthly statements loops over the customers and writes one statement for each',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: six customers
      // WHEN: the scheduled Monthly statements runs
      // THEN: its run completes and six statements are written, one per customer
      await expectMonthlyStatementsLoop(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-042: AUT-08 · an approved refund runs Mark order refunded, whose own run marks the order Refunded',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a small request Mia (finance) filed on AP-1032
      // WHEN: Theo approves it, a request that is not his own
      // THEN: a Mark order refunded run names AP-1032, and the order reads Refunded
      await expectMarkRefundedSubworkflow(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-043: AUT-09 · the refund approval retries a failing run three times, then Refund approval failed takes it as its error handler',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the scaffolded refund-approval and refund-failed files
      // WHEN: they are read
      // THEN: the approval retries three times, and the handler starts on its failure and is on
      await expectApprovalRetriedThenHandled()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-044: AUT-12 · the template emails the customer billing address when its refund is approved',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the approved path sends an email
      // WHEN: Rosa approves a request on AP-1042
      // THEN: billing@alderstudio.example gets an email about its refund
      await expectCustomerEmailedOnApproval(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-045: AUT-13 · the scheduled Monthly statements, the Order intake webhook and a return request from the portal run as the Automation account, which their runs name, and what it writes is signed by that account',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded Automation account
      // WHEN: Monthly statements runs on its schedule, the storefront calls Order intake and Jo asks for a return
      // THEN: the three runs acted as the account, and the statements carry it
      await expectAutomationAccountActs(app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-046: AUT-14 · Make invoice in the order row menu writes the order as a PDF into its Invoice field',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: AP-1042 on the orders grid
      // WHEN: Theo chooses Make invoice in its row menu
      // THEN: the order's Invoice holds an AP-1042 PDF the documents bucket serves
      await expectInvoiceMade(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-047: AUT-15 · the Refund reminder starts on a new request and waits two days before reminding the admins',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Theo files a small request on AP-1044
      // WHEN: the Refund reminder starts on it
      // THEN: its run waits, and resumes about 48 hours later
      await expectReminderWaits(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-127: AUT-12 · whoever asked for a refund is emailed its outcome, approved or rejected, whoever decided it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two requests Theo filed above the threshold, on AP-1049 and AP-1047
      // WHEN: Mia approves the first and rejects the second
      // THEN: Theo receives "Your refund request on AP-1049 is approved" and "Your refund request on AP-1047 is rejected", and each request reads that decision
      await expectRequesterToldBothOutcomes(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-128: AUT-10 · nobody approves a refund of her own: her approval is not applied and the request is asked again of finance, where an admin may decide it, and approving it a second time rejects it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Mia's 350 EUR request on AP-1044, above the threshold, and Rosa's 120 EUR request on AP-1047
      // WHEN: Mia approves her own, Rosa then approves it, and Rosa approves her own twice
      // THEN: Mia's approval leaves it Pending and its order as it was, a new ask naming her waits for finance and Rosa and not for ops,
      // Rosa's approval writes Approved with her as the decider and refunds the order, and Rosa's own is Rejected and she is emailed so
      await expectNobodyApprovesHerOwn(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-AUT-REGRESSION: the refund approval and its run history work as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(540_000) // one more copy boots inside it

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-033: a decided request asks nobody', async () => {
        await expectDecidedRequestAsksNobody(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-034: the settings and the order are read', async () => {
        await expectWorkflowReadsSettingsAndOrder(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-035: an admin decides the large one', async () => {
        await expectAdminDecidesTheLargeOne(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-036: the run history', async () => {
        await expectRunHistory(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-037: the Stale orders check runs every morning, and its run lists the orders still Paid three days after they were placed', async () => {
        await expectStaleOrdersListed(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-038: Order intake files an order sent with the storefront token and answers its reference, answers 401 without the token and 422 naming a missing customer', async () => {
        await expectOrderIntakeWebhook(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-039: accepting an invitation starts the Welcome workflow, whose run names the new teammate and emails her the first steps', async () => {
        await expectWelcomeOnInvitation(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-040: the template adds a code step to the refund approval that rounds the amount to whole euros before asking', async () => {
        await expectAmountRoundedByCode(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-041: Monthly statements loops over the customers and writes one statement for each', async () => {
        await expectMonthlyStatementsLoop(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-042: an approved refund runs Mark order refunded, whose own run marks the order Refunded', async () => {
        await expectMarkRefundedSubworkflow(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-043: the refund approval retries a failing run three times, then Refund approval failed takes it as its error handler', async () => {
        await expectApprovalRetriedThenHandled()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-044: the template emails the customer billing address when its refund is approved', async () => {
        await expectCustomerEmailedOnApproval(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-045: the scheduled Monthly statements, the Order intake webhook and a return request from the portal run as the Automation account, which their runs name, and what it writes is signed by that account', async () => {
        await expectAutomationAccountActs(app.url(), app.dataDir())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-046: Make invoice in the order row menu writes the order as a PDF into its Invoice field', async () => {
        await expectInvoiceMade(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-127: whoever asked for a refund is emailed its outcome, approved or rejected, whoever decided it', async () => {
        await expectRequesterToldBothOutcomes(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-128: nobody approves a refund of her own: her approval is not applied and the request is asked again of finance, where an admin may decide it, and approving it a second time rejects it', async () => {
        await expectNobodyApprovesHerOwn(app.url())
      })

      // The criterion whose own describe boots with the AI mock, on a copy of its own
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-048: the refund approval writes a one-line summary of the reason, by a model', async () => {
        await withBootedCopy(
          async () => ({
            env: {
              ...mailpit.getSmtpEnv('support@alderpine.example', {
                fromName: 'Alder & Pine Supply',
              }),
              ...ai.getEnv(),
            },
          }),
          (copy) => expectReasonSummarised(copy.url)
        )
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-047: the Refund reminder starts on a new request and waits two days before reminding the admins', async () => {
        await expectReminderWaits(app.url())
      })
    }
  )
})

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-006: Workflows and approvals, with an AI provider', () => {
  // The model the operator chooses, played by the shared AI mock: without one the summary
  // step answers ai_not_configured and, being continueOnError, leaves the summary empty
  const app = useSeededTemplate(() => ({
    ...mailpit.getSmtpEnv('support@alderpine.example', { fromName: 'Alder & Pine Supply' }),
    ...ai.getEnv(),
  }))

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-048: AUT-16 · the template adds an AI step to the refund approval that writes a one-line summary of the reason',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the refund approval's AI step, a model answering through the mock
      // WHEN: Theo files a long reason on AP-1047
      // THEN: the request carries the model's one-line summary
      await expectReasonSummarised(app.url())
    }
  )
})
