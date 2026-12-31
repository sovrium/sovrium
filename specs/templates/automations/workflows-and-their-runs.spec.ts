/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { projectNotes } from '@/specs/helpers/project-notes'
import {
  ARI,
  LOU,
  WEBHOOK,
  WEBHOOK_TOKEN,
  apiAs,
  expectDrawerToShow,
  failuresSince,
  listRecords,
  listRuns,
  listWorkflows,
  openedDrawer,
  recordBy,
  removeOrders,
  runDetail,
  scaffoldFile,
  scaffoldNotes,
  scaffoldTemplate,
  sendSale,
  serverEnv,
  signIn,
  startFileServer,
  startReceiver,
  useSeededTemplate,
  userIdOf,
  writtenJustNow,
} from './birch'
import type { ReceivedRequest, RecordRow, RunDetail, RunRow, RunStep } from './birch'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: workflows and their runs (area AUT)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-006)
 * Rows: docs/user-stories/template-apps/automations/stories.md, AUT-01 to AUT-39
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 *
 * The app boots against the E2E AI mock (`ai.getEnv()`) and with the shop's feed and page, and the
 * operator's web search, pointed at a local receiver, for the criteria that read them. Each
 * criterion sends its own sales, with references of its own, and deletes the orders they wrote.
 */

const ai = new AiTestHelper()

/** The run a workflow made for the sale `ref`, once it has ended. */
async function runForSale(
  api: APIRequestContext,
  url: string,
  automation: string,
  ref: string
): Promise<RunDetail> {
  const ended = new Set(['completed', 'skipped', 'failed', 'exhausted', 'completed-with-errors'])
  await expect
    .poll(
      async () =>
        (await listRuns(api, url)).find(
          (run) =>
            run.automationName === automation &&
            run.triggerData?.body?.['ref'] === ref &&
            ended.has(run.status)
        )?.id ?? '',
      { timeout: 30_000 }
    )
    .not.toBe('')
  const run = (await listRuns(api, url)).find(
    (r) => r.automationName === automation && r.triggerData?.body?.['ref'] === ref
  )
  return runDetail(api, url, String(run?.id))
}

/** The names of the branches a run of capture-order took. */
const branchesTaken = (run: RunDetail): readonly string[] => {
  const route = run.steps.find((step) => step.name === 'route')
  return ((route?.output as { matched?: readonly string[] } | null)?.matched ?? []).slice()
}

/** A step of a run by its name, at the top level or inside any branch. */
const findStep = (steps: readonly RunStep[], name: string): RunStep | undefined =>
  steps.find((step) => step.name === name) ??
  steps
    .flatMap((step) => step.paths ?? [])
    .map((path) => findStep(path.steps, name))
    .find((found) => found !== undefined)

/** The steps of one branch of a capture-order run. */
const branchSteps = (run: RunDetail, branch: string): readonly RunStep[] =>
  run.steps.find((step) => step.name === 'route')?.paths?.find((p) => p.name === branch)?.steps ??
  []

/** The orders the shop's feed lists, changed by the criterion that polls it. */
const shopFeed: Record<string, unknown>[] = []

/** The items of the paper mill's feed, set by the criterion that reads it. */
const millFeed: { id: string; title: string }[] = []

/** The paper mill's RSS document, holding the items of `millFeed`. */
const millFeedDocument = (): string => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Moulin des Trois Parapluies</title><link>https://mill.example/</link>
<description>New papers from the mill</description>
${millFeed
  .map(
    (item) =>
      `<item><guid>${item.id}</guid><title>${item.title}</title><link>https://mill.example/${item.id}</link></item>`
  )
  .join('\n')}
</channel></rss>`

/** The key the shop's own API takes, as the birch-shop connection sends it. */
const SHOP_KEY = 'birch-shop-api-key-0123456789'

/** The shop's home page, as check-shop-page reads it. */
const SHOP_PAGE_TITLE = 'Birch & Co · Paper goods'
const SHOP_PAGE = `<!doctype html><html><head><title>${SHOP_PAGE_TITLE}</title>
<style>h1 { color: green }</style></head><body><h1>Birch &amp; Co</h1>
<p>Dot-grid notebooks, back in stock.</p><script>document.title = 'changed'</script></body></html>`

/** What the receiver standing in for the outside services was asked. */
const outside: { received: readonly ReceivedRequest[] } = { received: [] }

/** What the operator's web search answers for Desk & Co, and the page it leads to. */
const COMPANY_PAGE = `<!doctype html><html><head><title>About Desk &amp; Co</title></head>
<body><h1>Desk &amp; Co</h1><p>Refurbished desks and lamps for studios, from a workshop in Ghent.</p>
</body></html>`
const searchResults = (base: string): string =>
  JSON.stringify({
    results: [
      {
        title: 'About Desk & Co',
        url: `${base}/companies/desk-and-co`,
        content: 'Desk & Co, refurbished office furniture.',
      },
    ],
  })

/** What the web search was asked, so far. */
const searched = (): readonly ReceivedRequest[] =>
  outside.received.filter((request) => request.path.startsWith('/search'))

/** Run a workflow by hand as `as`, and read the run once it has ended, as the admin. */
async function runByHand(
  admin: APIRequestContext,
  url: string,
  automation: string,
  by: { readonly as?: APIRequestContext; readonly data?: Readonly<Record<string, unknown>> } = {}
): Promise<RunDetail> {
  const { as: api = admin, data = {} } = by
  const started = await api.post(`${url}/api/automations/${automation}/trigger`, { data })
  const { id } = (await started.json()) as { readonly id?: string }
  expect(id, `${automation} answered ${started.status()} and no run`).toBeDefined()
  await expect
    .poll(async () => (await runDetail(admin, url, String(id))).status, { timeout: 60_000 })
    .toMatch(/^(completed|skipped|failed|exhausted)$/)
  return runDetail(admin, url, String(id))
}

/** Delete the exports a criterion made, those `before` does not hold. */
async function removeNewExports(
  api: APIRequestContext,
  url: string,
  before: ReadonlySet<string | number>
): Promise<void> {
  for (const made of (await listRecords(api, url, 'exports')).filter((e) => !before.has(e.id))) {
    await api.delete(`${url}/api/tables/exports/records/${made.id}`)
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-024 — AUT-01 */
async function expectCaptureOrderSteps(page: Page, url: string): Promise<void> {
  const sent = await sendSale(url, {
    ref: 'BC-7201',
    email: 'mila.novak@example.com',
    total: 240,
    items: 12,
    channel: 'Market stall',
  })
  expect(sent.status).toBeLessThan(300)
  try {
    // One trigger, then its steps in order, each completed and kept in the run:
    // the condition, the order written and the branches, whatever steps the
    // workflow runs between them
    const run = await runForSale(page.request, url, 'capture-order', 'BC-7201')
    expect(run.status).toBe('completed')
    const names = run.steps.map((step) => step.name)
    expect(names.filter((n) => ['skipTestOrders', 'createOrder', 'route'].includes(n))).toEqual([
      'skipTestOrders',
      'createOrder',
      'route',
    ])
    expect(
      run.steps
        .filter((s) => ['skipTestOrders', 'createOrder', 'route'].includes(s.name))
        .every((step) => step.status === 'completed')
    ).toBe(true)
    expect(run.steps.some((step) => step.status === 'failed')).toBe(false)
  } finally {
    await removeOrders(page.request, url, 'BC-7201')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-025 — AUT-03 */
async function expectWebhookBodyBecomesOrder(page: Page, url: string): Promise<void> {
  const before = Date.now()
  const sent = await sendSale(url, {
    ref: 'BC-7202',
    email: 'paul.lenoir@example.com',
    total: 37.4,
    items: 2,
    channel: 'Wholesale',
  })
  expect(sent.status).toBeLessThan(300)
  try {
    // Each of the five values of the body is written into the order
    const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7202'])
    expect(order.fields['customer_email']).toBe('paul.lenoir@example.com')
    expect(order.fields['total']).toBe(37.4)
    expect(order.fields['items']).toBe(2)
    expect(order.fields['channel']).toBe('Wholesale')
    // And it is stamped with the moment it arrived
    const received = Date.parse(String(order.fields['received_at']))
    expect(received).toBeGreaterThanOrEqual(before - 60_000)
    expect(received).toBeLessThanOrEqual(Date.now() + 60_000)
  } finally {
    await removeOrders(page.request, url, 'BC-7202')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-026 — AUT-04 */
async function expectDigestScheduled(page: Page, url: string): Promise<void> {
  const digest = (await listWorkflows(page.request, url)).find((w) => w.name === 'morning-digest')
  expect(digest?.state).toBe('active')
  expect(digest?.triggers.map((t) => [t.type, t.label])).toEqual([
    ['cron', 'Schedule · daily 08:00'],
  ])
}

/** APP-TEMPLATE-AUTOMATIONS-027 — AUT-05 */
async function expectTestSaleStopsAtCondition(page: Page, url: string): Promise<void> {
  const sent = await sendSale(url, {
    ref: 'BC-7203',
    email: 'shop-test@birchandco.example',
    total: 1,
    items: 1,
    channel: 'Web shop',
    test: true,
  })
  expect(sent.status).toBeLessThan(300)
  // The run ends at the condition, as a stop and not an error, and writes nothing
  const run = await runForSale(page.request, url, 'capture-order', 'BC-7203')
  expect(run.status).toBe('skipped')
  expect(run.steps.map((step) => step.name)).not.toContain('createOrder')
  expect(
    (await listRecords(page.request, url, 'orders')).some(
      (r) => r.fields['order_ref'] === 'BC-7203'
    )
  ).toBe(false)
}

/** APP-TEMPLATE-AUTOMATIONS-028 — AUT-06 */
async function expectBranchesByChannel(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7204',
    email: 'eva.lind@example.com',
    total: 30,
    items: 2,
    channel: 'Market stall',
  })
  await sendSale(url, {
    ref: 'BC-7205',
    email: 'omid.farahani@example.com',
    total: 45,
    items: 3,
    channel: 'Web shop',
  })
  try {
    // The market-stall sale takes its branch and is Packed
    const stall = await runForSale(page.request, url, 'capture-order', 'BC-7204')
    expect(branchesTaken(stall)).toEqual(['market-stall'])
    expect(
      (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7204'])).fields['status']
    ).toBe('Packed')
    // The web-shop sale takes no branch and waits as New
    const web = await runForSale(page.request, url, 'capture-order', 'BC-7205')
    expect(branchesTaken(web)).toEqual([])
    expect(
      (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7205'])).fields['status']
    ).toBe('New')
  } finally {
    await removeOrders(page.request, url, 'BC-7204')
    await removeOrders(page.request, url, 'BC-7205')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-029 — AUT-11 */
async function expectDigestCountsBackOneDay(page: Page, url: string): Promise<void> {
  const before = new Set((await listRecords(page.request, url, 'digests')).map((d) => d.id))
  const asked = Date.now()
  const run = await page.request.post(`${url}/api/automations/morning-digest/trigger`, {
    data: {},
  })
  expect(run.status()).toBeLessThan(300)
  const output = ((await run.json()) as { output?: { instant?: string } }).output
  try {
    // The last day starts exactly one day before the run
    const since = Date.parse(String(output?.instant))
    expect(Math.abs(asked - 86_400_000 - since)).toBeLessThan(60_000)
    // The digest it keeps counts and sums the orders received since then
    const recent = (await listRecords(page.request, url, 'orders')).filter(
      (r) => Date.parse(String(r.fields['received_at'])) >= since
    )
    const digest = (await listRecords(page.request, url, 'digests')).find((d) => !before.has(d.id))
    expect(digest?.fields['orders']).toBe(recent.length)
    expect(Number(digest?.fields['revenue'] ?? 0)).toBeCloseTo(
      recent.reduce((sum, r) => sum + Number(r.fields['total']), 0),
      2
    )
  } finally {
    for (const digest of (await listRecords(page.request, url, 'digests')).filter(
      (d) => !before.has(d.id)
    )) {
      await page.request.delete(`${url}/api/tables/digests/records/${digest.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-030 — AUT-13 */
async function expectWarehouseCalledOnceSwitchedOn(): Promise<void> {
  // The template's own notify-warehouse, switched on the way its file says
  const warehouse = await startReceiver()
  const scaffold = await scaffoldTemplate({ demo: false })
  const file = join(scaffold.dir, 'config', 'automations', 'notify-warehouse.yaml')
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(/^enabled: false$/m, 'enabled: true'),
    'utf8'
  )
  const port = new URL(warehouse.url).port
  const server = await startCliWithConfigFile(scaffold.configPath, {
    port: 0,
    dataDir: scaffold.dataDir,
    env: {
      ...serverEnv(scaffold.dataDir),
      WAREHOUSE_WEBHOOK_URL: `${warehouse.url}/orders`,
      // The call goes over the warehouse connection: with its key unset the run is skipped
      WAREHOUSE_API_KEY: 'wh-test-key-7206',
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${port}`,
    },
  })
  try {
    // A web-shop sale reaches the warehouse as JSON: its reference, items and email
    const sent = await sendSale(server.url, {
      ref: 'BC-7206',
      email: 'jun.sato@example.com',
      total: 58,
      items: 4,
      channel: 'Web shop',
    })
    expect(sent.status).toBeLessThan(300)
    await expect.poll(() => warehouse.received.length, { timeout: 30_000 }).toBe(1)
    expect(warehouse.received[0]?.path).toBe('/orders')
    const body = warehouse.received[0]?.body as Record<string, unknown>
    expect(body).toMatchObject({ ref: 'BC-7206', email: 'jun.sato@example.com' })
    expect(String(body['items'])).toBe('4')
  } finally {
    await server.cleanup()
    await scaffold.cleanup()
    await warehouse.close()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-031 — AUT-15 */
async function expectLargeSaleEmailsOwner(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7207',
    email: 'noor.amini@example.com',
    total: 320,
    items: 16,
    channel: 'Web shop',
  })
  await sendSale(url, {
    ref: 'BC-7208',
    email: 'leo.marchetti@example.com',
    total: 19.9,
    items: 1,
    channel: 'Web shop',
  })
  try {
    // A sale of 200 euros or more runs the email to the owner
    const large = await runForSale(page.request, url, 'capture-order', 'BC-7207')
    expect(branchesTaken(large)).toContain('large-order')
    expect(branchSteps(large, 'large-order').map((s) => [s.name, s.status])).toEqual([
      ['tellOwner', 'completed'],
    ])
    // A smaller one sends nothing
    const small = await runForSale(page.request, url, 'capture-order', 'BC-7208')
    expect(branchesTaken(small)).not.toContain('large-order')
  } finally {
    await removeOrders(page.request, url, 'BC-7207')
    await removeOrders(page.request, url, 'BC-7208')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-032 — AUT-20 */
async function expectRunHistoryOpensARun(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7209',
    email: 'ada.kowalski@example.com',
    total: 24,
    items: 2,
    channel: 'Web shop',
  })
  try {
    await runForSale(page.request, url, 'capture-order', 'BC-7209')
    // Run history lists the run under its workflow, trigger and how it ended
    await page.goto(`${url}/runs`)
    await expect(page.getByRole('heading', { level: 1, name: 'Run history' })).toBeVisible()
    const runs = page.getByRole('table', { name: 'Runs' })
    const row = runs.locator('tbody tr').filter({ hasText: 'New sale → order' }).first()
    await expect(row).toContainText('Webhook')
    await expect(row).toContainText('Succeeded')
    // A row opens the run, step by step, in the console
    await row.click()
    await expect(page).toHaveURL(/\/_admin\/runs\/[0-9a-f-]+/)
    const steps = page.getByRole('region', { name: 'Steps' })
    for (const step of ['Skip test orders', 'Create order', 'Route']) {
      await expect(steps).toContainText(step)
    }
  } finally {
    await removeOrders(page.request, url, 'BC-7209')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-033 — AUT-21 */
async function expectRunReRun(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7210',
    email: 'rosa.lima@example.com',
    total: 33,
    items: 2,
    channel: 'Web shop',
  })
  try {
    const first = await runForSale(page.request, url, 'capture-order', 'BC-7210')
    // The admin re-runs it, and a second run completes with the same sale
    const replayed = await page.request.post(`${url}/api/automations/runs/${first.id}/replay`, {
      data: {},
    })
    expect(replayed.status()).toBeLessThan(300)
    const second = ((await replayed.json()) as { runId: string }).runId
    expect(second).not.toBe(first.id)
    await expect
      .poll(async () => (await runDetail(page.request, url, second)).status, { timeout: 30_000 })
      .toBe('completed')
    expect(
      (await listRuns(page.request, url)).filter((r) => r.triggerData?.body?.['ref'] === 'BC-7210')
    ).toHaveLength(2)
  } finally {
    await removeOrders(page.request, url, 'BC-7210')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-034 — AUT-22 */
async function expectFailureHandler(page: Page, url: string): Promise<void> {
  // log-failure is on, started by any run that failed after its retries
  const handler = (await listWorkflows(page.request, url)).find((w) => w.name === 'log-failure')
  expect(handler?.state).toBe('active')
  expect(handler?.triggers.map((t) => t.type)).toEqual(['automation-failure'])

  // The open failure the template ships reads by the workflow's label, not its file name
  await page.goto(`${url}/failures`)
  await expect(page.getByRole('heading', { level: 1, name: 'Failures' })).toBeVisible()
  const seeded = page
    .locator('[data-component-type="data-table"] tbody tr')
    .filter({ hasText: "Invalid option for field 'channel'" })
  await expect(seeded.locator('td[data-field="workflow"]')).toHaveText(/New sale → order/)

  // A sale from a channel the Orders table does not know fails capture-order for real
  const email = 'pop.up.buyer@example.com'
  const sent = await sendSale(url, {
    ref: 'BC-7290',
    email,
    total: 35,
    items: 2,
    channel: 'Pop-up shop',
  })
  // The webhook answers as the run ends: a failed run is answered 500
  expect(sent.status).toBe(500)
  let failureId = ''
  try {
    const run = await runForSale(page.request, url, 'capture-order', 'BC-7290')
    expect(['failed', 'exhausted']).toContain(run.status)
    // log-failure writes it to Failures: the workflow by its label, the error
    // the step returned, the attempts it took and the run's id
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'failures')).find(
            (r) => String(r.fields['run_id']) === String(run.id)
          )?.id ?? '',
        { timeout: 60_000 }
      )
      .not.toBe('')
    const failure = (await listRecords(page.request, url, 'failures')).find(
      (r) => String(r.fields['run_id']) === String(run.id)
    )
    failureId = String(failure?.id)
    expect(failure?.fields['workflow']).toBe('New sale → order')
    expect(String(failure?.fields['error'])).toContain("Invalid option for field 'channel'")
    expect(Number(failure?.fields['attempts'])).toBeGreaterThanOrEqual(1)
    expect(failure?.fields['status']).toBe('Open')
    // And the failed run wrote no order: it is undone as a whole
    expect(
      (await listRecords(page.request, url, 'orders')).filter(
        (r) => r.fields['order_ref'] === 'BC-7290'
      )
    ).toHaveLength(0)
  } finally {
    if (failureId !== '')
      await page.request.delete(`${url}/api/tables/failures/records/${failureId}`)
    await removeOrders(page.request, url, 'BC-7290')
    for (const buyer of (await listRecords(page.request, url, 'buyers')).filter(
      (r) => r.fields['email'] === email
    )) {
      await page.request.delete(`${url}/api/tables/buyers/records/${buyer.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-035 — AUT-26 */
async function expectWorkflowsPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/workflows`)
  await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible()
  // The page tells how to switch a workflow on
  await expect(page.getByText(/To switch one on/)).toBeVisible()
  // Each workflow reads by its label, its file, its trigger and its state
  const table = page.getByRole('table', { name: 'Workflows' })
  for (const [label, file, state] of [
    ['New sale → order', 'capture-order', 'On'],
    ['Every morning → digest', 'morning-digest', 'On'],
    ['New web-shop order → warehouse', 'notify-warehouse', 'Off'],
    ['Failed run → Failures', 'log-failure', 'On'],
  ] as const) {
    const row = table.locator('tbody tr').filter({ hasText: label })
    await expect(row, label).toContainText(file)
    await expect(row.locator('td[data-field="state"]'), label).toHaveText(new RegExp(state))
  }
}

/** APP-TEMPLATE-AUTOMATIONS-036 — AUT-28 */
async function expectTokenIsAVariable(url: string): Promise<void> {
  // The scaffold names the token and the warehouse address as variables to set
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('ORDERS_WEBHOOK_TOKEN=')
  expect(env).toContain('WAREHOUSE_WEBHOOK_URL=')
  // And the webhook answers only the token the variable holds
  const wrong = await sendSale(
    url,
    { ref: 'BC-7211', email: 'x@example.com', total: 1, items: 1, channel: 'Web shop' },
    'not-the-token'
  )
  expect(wrong.status).toBe(401)
  expect(WEBHOOK).toBe('/api/automations/capture-order/webhook')
}

/** APP-TEMPLATE-AUTOMATIONS-037 — AUT-02 */
async function expectShopFeedPolled(page: Page, url: string): Promise<void> {
  // poll-shop-orders runs on a schedule, every 15 minutes
  const poll = (await listWorkflows(page.request, url)).find((w) => w.name === 'poll-shop-orders')
  expect(poll?.triggers.map((t) => t.type)).toEqual(['cron'])
  const pollNow = async (): Promise<void> => {
    const run = await page.request.post(`${url}/api/automations/poll-shop-orders/trigger`, {
      data: {},
    })
    expect(run.status()).toBeLessThan(300)
  }
  // Each pass polls orders of its own: the poll remembers every order it has seen
  const pass = Date.now().toString(36).slice(-5)
  const [first, second, third] = ['BC-7230', 'BC-7231', 'BC-7232'].map((r) => `${r}-${pass}`)
  const refs = [first, second, third] as const
  const count = async (ref: string): Promise<number> =>
    (await listRecords(page.request, url, 'orders')).filter((r) => r.fields['order_ref'] === ref)
      .length
  try {
    // The feed holds two orders, polled once and then again
    shopFeed.splice(
      0,
      shopFeed.length,
      { ref: first, email: 'ola.berg@example.com', total: 33, items: 2, channel: 'Web shop' },
      { ref: second, email: 'tom.weber@example.com', total: 12, items: 1, channel: 'Web shop' }
    )
    await pollNow()
    await pollNow()
    // A third order appears in the feed, and the next poll writes it, once
    shopFeed.push({
      ref: third,
      email: 'ruth.klein@example.com',
      total: 48,
      items: 3,
      channel: 'Web shop',
    })
    await pollNow()
    await expect.poll(() => count(String(third)), { timeout: 30_000 }).toBe(1)
    // An order the poll has already seen is never written twice
    expect(await count(String(first))).toBeLessThanOrEqual(1)
    expect(await count(String(second))).toBeLessThanOrEqual(1)
  } finally {
    shopFeed.splice(0, shopFeed.length)
    for (const ref of refs) await removeOrders(page.request, url, String(ref))
  }
}

/** The Paris calendar day of an instant, as YYYY-MM-DD. */
const parisDay = (ms: number): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))

/** The offset of Paris from UTC at an instant, in milliseconds (one or two hours). */
const parisOffset = (ms: number): number => {
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'shortOffset' })
      .formatToParts(new Date(ms))
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT+1'
  return Number(/GMT([+-]\d+)/.exec(name)?.[1] ?? 0) * 3_600_000
}

/** Ten hours after the Paris midnight that opens `day` (YYYY-MM-DD): 10:00 Paris time. */
const tenInParis = (day: string): number => {
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`)
  return utcMidnight - parisOffset(utcMidnight - 3_600_000) + 10 * 3_600_000
}

/** The text-owner runs parked on their wait, read fresh. */
const parkedTexts = async (page: Page, url: string, ref = ''): Promise<readonly RunRow[]> =>
  (await listRuns(page.request, url)).filter(
    (run) =>
      run.automationName === 'text-owner' &&
      run.status === 'waiting-delay' &&
      JSON.stringify(run.triggerData ?? {}).includes(ref)
  )

/** APP-TEMPLATE-AUTOMATIONS-038 — AUT-07 */
async function expectReviewRequestWaits(page: Page, url: string): Promise<void> {
  // A new order of 200 euros or more waits ten minutes before the owner is texted: delay for
  const earlier = new Set((await parkedTexts(page, url)).map((run) => run.id))
  await sendSale(url, {
    ref: 'BC-7225',
    email: 'romy.vidal@example.com',
    total: 240,
    items: 9,
    channel: 'Web shop',
  })
  try {
    await expect
      .poll(
        async () =>
          (await parkedTexts(page, url, 'BC-7225')).filter((r) => !earlier.has(r.id)).length,
        {
          timeout: 30_000,
        }
      )
      .toBe(1)
    const text = (await parkedTexts(page, url, 'BC-7225')).find((run) => !earlier.has(run.id))
    const textRun = (await runDetail(page.request, url, String(text?.id))) as RunDetail & {
      readonly resumeAt?: string | null
    }
    const waited = Date.parse(String(textRun.resumeAt)) - Date.parse(textRun.startedAt)
    expect(waited).toBeGreaterThanOrEqual(9.5 * 60_000)
    expect(waited).toBeLessThanOrEqual(10.5 * 60_000)
    // Nothing is sent before the wait ends
    expect(textRun.steps.some((s) => s.name === 'textOwner')).toBe(false)
  } finally {
    for (const run of (await parkedTexts(page, url)).filter((r) => !earlier.has(r.id))) {
      await page.request.post(`${url}/api/automations/runs/${run.id}/cancel`)
    }
    await removeOrders(page.request, url, 'BC-7225')
  }

  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1041'])
  await page.request.patch(`${url}/api/tables/orders/records/${order.id}`, {
    data: { fields: { status: 'Shipped' } },
  })
  try {
    // The review request waits once the order is Shipped
    await expect
      .poll(async () =>
        (await listRuns(page.request, url))
          .filter((run) => run.automationName === 'ask-for-review')
          .map((run) => run.status)
      )
      .toContain('waiting-delay')
    // Until 10:00 Paris time, two days after the run started: delay until
    const parked = (await listRuns(page.request, url)).find(
      (run) => run.automationName === 'ask-for-review' && run.status === 'waiting-delay'
    )
    const detail = (await runDetail(page.request, url, String(parked?.id))) as RunDetail & {
      readonly resumeAt?: string | null
    }
    const twoDaysOn = parisDay(Date.parse(detail.startedAt) + 2 * 86_400_000)
    expect(parisDay(Date.parse(String(detail.resumeAt)))).toBe(twoDaysOn)
    expect(Date.parse(String(detail.resumeAt))).toBe(tenInParis(twoDaysOn))
  } finally {
    for (const run of (await listRuns(page.request, url)).filter(
      (r) => r.automationName === 'ask-for-review' && r.status === 'waiting-delay'
    )) {
      await page.request.post(`${url}/api/automations/runs/${run.id}/cancel`)
    }
    await page.request.patch(`${url}/api/tables/orders/records/${order.id}`, {
      data: { fields: { status: 'New' } },
    })
  }

  // An imported list is written one order a second: delay after queue
  const before = new Set(
    (await listRuns(page.request, url))
      .filter((run) => run.automationName === 'import-orders')
      .map((run) => run.id)
  )
  const sent = await fetch(`${url}/api/automations/import-orders/webhook`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WEBHOOK_TOKEN}`, 'Content-Type': 'text/csv' },
    body: 'ref,email,total,items,channel\nBC-7223,ines@example.com,14,1,Wholesale\nBC-7224,jon@example.com,9,1,Wholesale\n',
  })
  try {
    expect(sent.status).toBeLessThan(300)
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).find(
            (run) =>
              run.automationName === 'import-orders' &&
              !before.has(run.id) &&
              run.status === 'completed'
          )?.id ?? '',
        { timeout: 30_000 }
      )
      .not.toBe('')
    const run = (await listRuns(page.request, url)).find(
      (r) => r.automationName === 'import-orders' && !before.has(r.id)
    )
    const detail = (await runDetail(page.request, url, String(run?.id))) as RunDetail & {
      readonly durationMs?: number
    }
    // Two lines, a second before each: the run lasts two seconds at least
    expect(Number(detail.durationMs)).toBeGreaterThanOrEqual(1900)
    expect(
      (await listRecords(page.request, url, 'orders'))
        .map((r) => String(r.fields['order_ref']))
        .filter((ref) => ref === 'BC-7223' || ref === 'BC-7224')
        .sort()
    ).toEqual(['BC-7223', 'BC-7224'])
  } finally {
    await removeOrders(page.request, url, 'BC-7223')
    await removeOrders(page.request, url, 'BC-7224')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-039 — AUT-08 */
async function expectOneLinePerItem(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7212',
    email: 'hana.ito@example.com',
    total: 27.5,
    items: 7,
    channel: 'Web shop',
    lines: [
      { sku: 'NB-A5-DOT', qty: 2 },
      { sku: 'PEN-FINE-BLK', qty: 5 },
    ],
  })
  try {
    // One order line for each item of the sale
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'order_lines'))
            .filter((r) => r.fields['order_ref'] === 'BC-7212')
            .map((r) => r.fields['sku'])
            .sort(),
        { timeout: 30_000 }
      )
      .toEqual(['NB-A5-DOT', 'PEN-FINE-BLK'])
  } finally {
    await removeOrders(page.request, url, 'BC-7212')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-040 — AUT-09 */
async function expectPackingLabelFromCalledWorkflow(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7213',
    email: 'yara.haddad@example.com',
    total: 41,
    items: 3,
    channel: 'Web shop',
  })
  try {
    // capture-order calls the packing-label workflow and keeps its answer
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).some(
            (run) => run.automationName === 'packing-label' && run.status === 'completed'
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
    await expect
      .poll(async () =>
        String(
          (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7213'])).fields[
            'packing_label'
          ] ?? ''
        )
      )
      .toContain('BC-7213')
  } finally {
    await removeOrders(page.request, url, 'BC-7213')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-041 — AUT-10 */
async function expectLargeWholesaleWaitsForApproval(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7214',
    email: 'buyer@grand-bureau.example',
    total: 1500,
    items: 300,
    channel: 'Wholesale',
  })
  try {
    // The run waits for the admin, and no order is written before she approves
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).find(
            (r) => r.triggerData?.body?.['ref'] === 'BC-7214'
          )?.status,
        { timeout: 30_000 }
      )
      .toBe('waiting-approval')
    expect(
      (await listRecords(page.request, url, 'orders')).some(
        (r) => r.fields['order_ref'] === 'BC-7214'
      )
    ).toBe(false)
  } finally {
    const run = (await listRuns(page.request, url)).find(
      (r) => r.triggerData?.body?.['ref'] === 'BC-7214'
    )
    if (run !== undefined) await page.request.post(`${url}/api/automations/runs/${run.id}/cancel`)
    await removeOrders(page.request, url, 'BC-7214')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-042 — AUT-12 */
async function expectPackingNoteFromCode(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7215',
    email: 'ivo.petrov@example.com',
    total: 52,
    items: 4,
    channel: 'Web shop',
  })
  try {
    // A code step writes the packing note, counting the items
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7215'])).fields[
              'packing_note'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toMatch(/Pack 4 items/)
  } finally {
    await removeOrders(page.request, url, 'BC-7215')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-043 — AUT-14 */
async function expectSequenceKeptBetweenRuns(page: Page, url: string): Promise<void> {
  for (const ref of ['BC-7216', 'BC-7217']) {
    await sendSale(url, { ref, email: 'seq@example.com', total: 10, items: 1, channel: 'Web shop' })
  }
  try {
    // A number kept between runs gives each order the next one in turn
    await expect
      .poll(async () => {
        const first = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7216'])
        const second = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7217'])
        return Number(second.fields['sequence']) - Number(first.fields['sequence'])
      })
      .toBe(1)
  } finally {
    await removeOrders(page.request, url, 'BC-7216')
    await removeOrders(page.request, url, 'BC-7217')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-044 — AUT-16 */
async function expectOwnerTextedOverTwilio(page: Page, url: string): Promise<void> {
  // A workflow texts the owner over the Twilio connection, whose variables the scaffold lists
  const text = (await listWorkflows(page.request, url)).find((w) => w.name === 'text-owner')
  expect(text?.triggers.map((t) => t.type)).toEqual(['record'])
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('TWILIO_ACCOUNT_SID=')
  expect(env).toContain('OWNER_PHONE=')
}

/** APP-TEMPLATE-AUTOMATIONS-045 — AUT-17 */
async function expectShopPageChecked(page: Page, url: string): Promise<void> {
  // check-shop-page reads the shop's home page as text, its title and its words
  const run = await page.request.post(`${url}/api/automations/check-shop-page/trigger`, {
    data: {},
  })
  expect(run.status()).toBeLessThan(300)
  const id = ((await run.json()) as { id: string }).id
  await expect
    .poll(async () => (await runDetail(page.request, url, id)).status, { timeout: 30_000 })
    .toBe('completed')
  const read = (await runDetail(page.request, url, id)).steps.find((s) => s.name === 'readShopPage')
  expect(read?.status).toBe('completed')
  type ReadPage = { title?: string; text?: string }
  const kept = read?.output as (ReadPage & { result?: ReadPage }) | null | undefined
  const output = kept?.title === undefined ? kept?.result : kept
  expect(output?.title).toBe(SHOP_PAGE_TITLE)
  expect(output?.text).toContain('Dot-grid notebooks, back in stock')
}

/** APP-TEMPLATE-AUTOMATIONS-046 — AUT-18 */
async function expectNotesTranslated(page: Page, url: string): Promise<void> {
  await ai.seedResponse('livraison', 'Thank you, please deliver before Friday.')
  await sendSale(url, {
    ref: 'BC-7218',
    email: 'chloe.martin@example.com',
    total: 22,
    items: 2,
    channel: 'Web shop',
    notes: 'Merci, livraison avant vendredi svp.',
  })
  try {
    // The notes are kept in English beside the original
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7218'])).fields[
              'notes_en'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('deliver before Friday')
  } finally {
    await removeOrders(page.request, url, 'BC-7218')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-047 — AUT-19 */
async function expectCsvOfOrdersBecomesOrders(page: Page, url: string): Promise<void> {
  const sent = await fetch(`${url}/api/automations/import-orders/webhook`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WEBHOOK_TOKEN}`, 'Content-Type': 'text/csv' },
    body: 'ref,email,total,items,channel\nBC-7219,ana@example.com,12,1,Wholesale\nBC-7220,ben@example.com,18,2,Wholesale\n',
  })
  try {
    expect(sent.status).toBeLessThan(300)
    // One order per line of the file
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'orders'))
            .map((r) => String(r.fields['order_ref']))
            .filter((ref) => ref === 'BC-7219' || ref === 'BC-7220')
            .sort(),
        { timeout: 30_000 }
      )
      .toEqual(['BC-7219', 'BC-7220'])
  } finally {
    await removeOrders(page.request, url, 'BC-7219')
    await removeOrders(page.request, url, 'BC-7220')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-048 — AUT-23 */
async function expectBurstHeldForReview(): Promise<void> {
  // capture-order holds the sales of a burst past its threshold instead of running them
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const file = await readFile(
      join(scaffold.dir, 'config', 'automations', 'capture-order.yaml'),
      'utf8'
    )
    expect(file).toMatch(/^\s*floodProtection:/m)
    // And the notes tell how to release or discard what it held
    const notes = await projectNotes(scaffold.dir)
    expect(notes).toContain('sovrium automations held capture-order')
    expect(notes).toContain('--release')
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-049 — AUT-24 */
async function expectPreviewExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium preview')
}

/** APP-TEMPLATE-AUTOMATIONS-050 — AUT-25 */
async function expectHistoryExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('.sovrium/history')
}

/** APP-TEMPLATE-AUTOMATIONS-051 — AUT-27 */
async function expectSampleSaleRunByHand(page: Page, url: string): Promise<void> {
  // capture-order can also be started by hand, beside its webhook
  const capture = (await listWorkflows(page.request, url)).find((w) => w.name === 'capture-order')
  expect(capture?.triggers.map((t) => t.type)).toEqual(['webhook', 'manual'])
  // The admin runs it on a test sale of her own: it stops at the condition and writes no order
  const run = await page.request.post(`${url}/api/automations/capture-order/trigger`, {
    data: {
      ref: 'BC-7299',
      email: 'shop-test@birchandco.example',
      total: 1,
      items: 1,
      channel: 'Web shop',
      test: true,
    },
  })
  expect(run.status()).toBe(200)
  expect(((await run.json()) as { status: string }).status).toBe('skipped')
  expect(
    (await listRecords(page.request, url, 'orders')).some(
      (r) => r.fields['order_ref'] === 'BC-7299'
    )
  ).toBe(false)
}

/** APP-TEMPLATE-AUTOMATIONS-052 */
async function expectOneFilePerWorkflow(page: Page, url: string): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // One folder holds a file for each workflow, named after it
    const folder = join(scaffold.dir, 'config', 'automations')
    const files = await readdir(folder)
    expect(files).toEqual(expect.arrayContaining(['capture-order.yaml', 'log-failure.yaml']))
    for (const file of files) {
      const workflow = Bun.YAML.parse(await readFile(join(folder, file), 'utf8'))
      expect(`${(workflow as { readonly name: string }).name}.yaml`).toBe(file)
    }
    // And the app lists those workflows, with none left out
    const listed = (await listWorkflows(page.request, url)).map((w) => `${w.name}.yaml`)
    expect(listed.toSorted()).toEqual(files.toSorted())
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-053 — AUT-30 */
async function expectWholesaleOrderAssigned(page: Page, url: string): Promise<void> {
  await sendSale(url, {
    ref: 'BC-7221',
    email: 'buyer@papeterie-centrale.example',
    total: 180,
    items: 60,
    channel: 'Wholesale',
  })
  try {
    // A wholesale order is given to someone of the team to follow up
    const team = [await userIdOf(url, LOU), await userIdOf(url, ARI)]
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7221'])).fields[
              'owner'
            ] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toMatch(new RegExp(`^(${team.join('|')})$`))
  } finally {
    await removeOrders(page.request, url, 'BC-7221')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-091 — AUT-11 */
async function expectBasketZippedIntoLines(page: Page, url: string): Promise<void> {
  // The card reader sends the basket as two text lists, with no list of lines
  const sent = await sendSale(url, {
    ref: 'BC-7222',
    email: 'market-stall@birchandco.example',
    total: 21.5,
    items: 7,
    channel: 'Market stall',
    skus: 'NB-A5-DOT,PEN-FINE-BLK',
    quantities: '2,5',
  })
  expect(sent.status).toBeLessThan(300)
  try {
    // capture-order zips them, position by position, into one order line each
    const run = await runForSale(page.request, url, 'capture-order', 'BC-7222')
    expect(findStep(run.steps, 'zipBasket')?.status).toBe('completed')
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'order_lines'))
            .filter((r) => r.fields['order_ref'] === 'BC-7222')
            .map((r) => [String(r.fields['sku']), Number(r.fields['qty'])])
            .sort(),
        { timeout: 30_000 }
      )
      .toEqual([
        ['NB-A5-DOT', 2],
        ['PEN-FINE-BLK', 5],
      ])
  } finally {
    await removeOrders(page.request, url, 'BC-7222')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-094 — AUT-14 */
async function expectSupplierFeedInDigest(page: Page, url: string): Promise<void> {
  // Two new papers at the mill, under ids no earlier digest has seen (the
  // regression reads the feed again on the same boot, so the ids are fresh)
  const batch = Date.now()
  millFeed.splice(
    0,
    millFeed.length,
    { id: `mill-${batch}-cotton-a5`, title: 'Cotton paper, A5' },
    { id: `mill-${batch}-kraft-wrap`, title: 'Kraft wrapping roll' }
  )
  const before = new Set((await listRecords(page.request, url, 'digests')).map((d) => d.id))
  const newDigests = async (): Promise<readonly RecordRow[]> =>
    (await listRecords(page.request, url, 'digests')).filter((d) => !before.has(d.id))
  try {
    // The morning digest lists what is new at the mill
    const first = await page.request.post(`${url}/api/automations/morning-digest/trigger`, {
      data: {},
    })
    expect(first.status()).toBeLessThan(300)
    await expect.poll(async () => (await newDigests()).length, { timeout: 30_000 }).toBe(1)
    const news = String((await newDigests())[0]?.fields['supplier_news'] ?? '')
    expect(news).toContain('Cotton paper, A5')
    expect(news).toContain('Kraft wrapping roll')

    // The next morning, with nothing new at the mill, it lists neither
    const second = await page.request.post(`${url}/api/automations/morning-digest/trigger`, {
      data: {},
    })
    expect(second.status()).toBeLessThan(300)
    await expect.poll(async () => (await newDigests()).length, { timeout: 30_000 }).toBe(2)
    const later = (await newDigests()).find(
      (d) => !String(d.fields['supplier_news'] ?? '').includes('Cotton paper')
    )
    expect(later).toBeDefined()
    expect(String(later?.fields['supplier_news'] ?? '')).not.toContain('Kraft wrapping roll')
  } finally {
    millFeed.splice(0, millFeed.length)
    for (const digest of await newDigests()) {
      await page.request.delete(`${url}/api/tables/digests/records/${digest.id}`)
    }
  }
}

/** A sum of euros as the en-GB reader writes it: "€1,323.50". */
const euros = (amount: number): string =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(amount)

/** APP-TEMPLATE-AUTOMATIONS-095 — AUT-11 */
async function expectFiguresFormattedForPeople(page: Page, url: string): Promise<void> {
  const labelOf = async (ref: string): Promise<string> => {
    await expect
      .poll(
        async () =>
          String(
            (await recordBy(page.request, url, 'orders', ['order_ref', ref]).catch(() => null))
              ?.fields['packing_label'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .not.toBe('')
    return String(
      (await recordBy(page.request, url, 'orders', ['order_ref', ref])).fields['packing_label']
    )
  }

  // The packing label writes the channel in capitals and the count with its noun
  await sendSale(url, {
    ref: 'BC-7226',
    email: 'elif.demir@example.com',
    total: 33,
    items: 3,
    channel: 'Web shop',
  })
  await sendSale(url, {
    ref: 'BC-7227',
    email: 'otto.berg@example.com',
    total: 6.5,
    items: 1,
    channel: 'Market stall',
  })
  const before = new Set((await listRecords(page.request, url, 'digests')).map((d) => d.id))
  const newDigests = async (): Promise<readonly RecordRow[]> =>
    (await listRecords(page.request, url, 'digests')).filter((d) => !before.has(d.id))
  try {
    expect(await labelOf('BC-7226')).toBe('BC-7226 · WEB SHOP · 3 items')
    expect(await labelOf('BC-7227')).toBe('BC-7227 · MARKET STALL · 1 item')

    // The morning digest, the two sales among the day's orders, keeps its day in
    // one line: the count with its noun, the sum in euros
    const run = await page.request.post(`${url}/api/automations/morning-digest/trigger`, {
      data: {},
    })
    expect(run.status()).toBeLessThan(300)
    await expect.poll(async () => (await newDigests()).length, { timeout: 30_000 }).toBe(1)
    const digest = (await newDigests())[0]
    const count = Number(digest?.fields['orders'])
    expect(digest?.fields['headline']).toBe(
      `${count} ${count === 1 ? 'order' : 'orders'} for ${euros(Number(digest?.fields['revenue']))}`
    )
    expect(count).toBeGreaterThanOrEqual(2)
  } finally {
    await removeOrders(page.request, url, 'BC-7226')
    await removeOrders(page.request, url, 'BC-7227')
    for (const digest of await newDigests()) {
      await page.request.delete(`${url}/api/tables/digests/records/${digest.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-108 — AUT-33 */
async function expectWeekExportedAsCsv(page: Page, url: string): Promise<void> {
  // It is written every Friday, and whenever the admin asks
  const workflow = (await listWorkflows(page.request, url)).find((w) => w.name === 'export-orders')
  expect(workflow?.triggers.map((t) => t.type)).toEqual(['cron', 'manual'])

  const before = new Set((await listRecords(page.request, url, 'exports')).map((e) => e.id))
  const weekAgo = Date.now() - 7 * 86_400_000
  const week = (await listRecords(page.request, url, 'orders')).filter(
    (r) => Date.parse(String(r.fields['received_at'])) >= weekAgo
  )
  expect(week.length).toBeGreaterThan(0)
  try {
    // Lou asks for one now, on the Exports page
    await page.goto(`${url}/exports`)
    await expect(page.getByRole('heading', { level: 1, name: 'Exports' })).toBeVisible()
    await page.getByRole('button', { name: "Export the week's orders now" }).click()
    await expect(page.getByText("The week's orders are exported.").first()).toBeVisible()

    // One new export says how many orders its file holds
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'exports')).filter((e) => !before.has(e.id)).length,
        { timeout: 30_000 }
      )
      .toBe(1)
    const made = (await listRecords(page.request, url, 'exports')).find((e) => !before.has(e.id))
    expect(made?.fields['orders']).toBe(week.length)
    expect(writtenJustNow(made?.fields['exported_at'])).toBe(true)

    // Opened from the page, it gives the file: a header, then one line per order of the week
    await page.goto(`${url}/exports?record=${made?.id}`)
    const file = openedDrawer(page).getByRole('link', { name: /\.csv/ }).first()
    await expect(file).toBeVisible()
    const href = String(await file.getAttribute('href'))
    const downloaded = await page.request.get(new URL(href, url).href)
    expect(downloaded.status()).toBe(200)
    const lines = (await downloaded.text()).trim().split(/\r?\n/)
    expect(lines[0]).toBe('Order,Customer email,Total,Items,Channel,Status,Received')
    expect(lines).toHaveLength(week.length + 1)
    expect(
      lines
        .slice(1)
        .map((line) => line.split(',')[0])
        .sort()
    ).toEqual(week.map((r) => String(r.fields['order_ref'])).sort())
  } finally {
    await removeNewExports(page.request, url, before)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-109 — AUT-34 */
async function expectOrdersPostedToChatSigned(): Promise<void> {
  const secret = 'birch-chat-signing-secret-0123456789'
  const chat = await startReceiver()
  const scaffold = await scaffoldTemplate({ demo: false })
  // The scaffold lists the chat's address and the secret the chat checks a message with
  const listed = await readFile(join(scaffold.dir, '.env.example'), 'utf8')
  expect(listed).toContain('CHAT_WEBHOOK_URL=')
  expect(listed).toContain('CHAT_SIGNING_SECRET=')
  // orders-to-chat, switched on the way its file says
  const file = join(scaffold.dir, 'config', 'automations', 'orders-to-chat.yaml')
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(/^enabled: false$/m, 'enabled: true'),
    'utf8'
  )
  const server = await startCliWithConfigFile(scaffold.configPath, {
    port: 0,
    dataDir: scaffold.dataDir,
    env: {
      ...serverEnv(scaffold.dataDir),
      CHAT_WEBHOOK_URL: `${chat.url}/hooks/packing`,
      CHAT_SIGNING_SECRET: secret,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${new URL(chat.url).port}`,
    },
  })
  const lou = await apiAs(server.url, LOU)
  try {
    // With nothing to pack, an hour posts nothing
    expect((await runByHand(lou, server.url, 'orders-to-chat')).status).toBe('skipped')
    expect(chat.received).toHaveLength(0)

    // Two orders wait to be packed, and a third is packed already
    for (const [ref, status] of [
      ['BC-7301', 'New'],
      ['BC-7302', 'New'],
      ['BC-7303', 'Packed'],
    ] as const) {
      const typed = await lou.post('/api/tables/orders/records', {
        data: { fields: { order_ref: ref, channel: 'Web shop', status, items: 2, total: 20 } },
      })
      expect(typed.status(), ref).toBe(201)
    }
    expect((await runByHand(lou, server.url, 'orders-to-chat')).status).toBe('completed')

    // One message names the two, signed: an HMAC-SHA256 of its text under the secret
    expect(chat.received.map((call) => call.path)).toEqual(['/hooks/packing'])
    const text = String((chat.received[0]?.body as { text?: unknown } | undefined)?.text ?? '')
    expect(text).toContain('To pack at Birch & Co')
    expect(text).toContain('BC-7301')
    expect(text).toContain('BC-7302')
    expect(text).not.toContain('BC-7303')
    expect(chat.received[0]?.headers['x-birch-signature']).toBe(
      createHmac('sha256', secret).update(text).digest('hex')
    )
  } finally {
    await lou.dispose()
    await server.cleanup()
    await scaffold.cleanup()
    await chat.close()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-110 — AUT-35 */
async function expectExportRunKeepsNoAddress(page: Page, url: string): Promise<void> {
  const before = new Set((await listRecords(page.request, url, 'exports')).map((e) => e.id))
  const emails = (await listRecords(page.request, url, 'orders')).map((r) =>
    String(r.fields['customer_email'])
  )
  try {
    // The export reads the buyers' addresses, and its run keeps its outline: how it ended, and
    // its steps by name
    const run = await runByHand(page.request, url, 'export-orders')
    expect(run.status).toBe('completed')
    expect(run.steps.map((step) => step.name)).toEqual([
      'weekAgo',
      'weekOrders',
      'writeCsv',
      'storeCsv',
      'keepExport',
    ])
    // Not a value: no step keeps what it read or wrote, and no buyer's address shows
    expect(run.steps.every((step) => (step.output ?? undefined) === undefined)).toBe(true)
    const kept = JSON.stringify(run)
    expect(emails.filter((email) => kept.includes(email))).toEqual([])
  } finally {
    await removeNewExports(page.request, url, before)
  }
  // The shop feed is polled one run at a time, so a slow poll never meets the next one
  expect(await scaffoldFile('config/automations/poll-shop-orders.yaml')).toMatch(
    /concurrency:[\s{]*limit:\s*1\b/
  )
}

/** APP-TEMPLATE-AUTOMATIONS-111 — AUT-36 */
async function expectBuyerLookedUpOnTheWeb(page: Page, url: string): Promise<void> {
  const summary = 'Desk & Co refurbishes desks and lamps for studios, in Ghent.'
  await ai.seedResponse('Refurbished desks and lamps', summary)
  // The scaffold lists the address of the search service the operator runs
  expect(await scaffoldFile('.env.example')).toContain('SOVRIUM_SEARCH_URL=')
  const before = searched().length
  const buyer = await recordBy(page.request, url, 'buyers', ['email', 'buying@deskandco.example'])
  try {
    // Ari, a member, opens the buyer and asks for a look on the web
    await page.context().clearCookies()
    await signIn(page, url, ARI)
    await page.goto(`${url}/buyers?record=${buyer.id}`)
    await expectDrawerToShow(openedDrawer(page), 'Desk & Co')
    await openedDrawer(page).getByRole('button', { name: 'Look up on the web' }).click()
    await expect(page.getByText(/^Asked\. Reopen the buyer/).first()).toBeVisible()

    // The buyer keeps what the AI made of the page found, with the page's address and the date
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'buyers', ['email', 'buying@deskandco.example']))
            .fields['about'],
        { timeout: 30_000 }
      )
      .toBe(summary)
    const kept = await recordBy(page.request, url, 'buyers', ['email', 'buying@deskandco.example'])
    expect(String(kept.fields['about_source'])).toMatch(/\/companies\/desk-and-co$/)
    expect(writtenJustNow(kept.fields['looked_up_at'])).toBe(true)
    // The search went through the operator's own service, once, for the company
    expect(searched()).toHaveLength(before + 1)
    expect(decodeURIComponent(String(searched().at(-1)?.path).replaceAll('+', ' '))).toContain(
      'Desk & Co'
    )
    // Opened again, the buyer reads it
    await page.goto(`${url}/buyers?record=${buyer.id}`)
    await expectDrawerToShow(openedDrawer(page), summary)
  } finally {
    await page.context().clearCookies()
    await signIn(page, url, LOU)
    await page.request.patch(`${url}/api/tables/buyers/records/${buyer.id}`, {
      data: { fields: { about: null, about_source: null, looked_up_at: null } },
    })
  }
}

/** APP-TEMPLATE-AUTOMATIONS-114 — AUT-37 */
async function expectFailedBookingRolledBackToItsCommit(page: Page, url: string): Promise<void> {
  const since = Date.now() - 1000
  const ari = await apiAs(url, ARI)
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1043'])
  expect(order.fields['status']).toBe('New')
  try {
    // Ari books a collection of BC-1043; the courier's client is set, but nobody has connected it
    const run = await runByHand(page.request, url, 'book-courier', {
      as: ari,
      data: { recordId: order.id },
    })
    expect(['failed', 'exhausted']).toContain(run.status)
    // The run had marked the order Packed before it asked the courier, last
    const taken = run.steps.find((step) => step.name === 'courierSetUp')?.paths
    const steps = taken?.find((path) => path.name === 'set-up')?.steps ?? []
    expect(steps.map((step) => step.name)).toEqual([
      'noteAsking',
      'keepTheLine',
      'markPacked',
      'askCourier',
    ])
    expect(steps.at(-1)?.status).toBe('failed')

    // What it wrote after its commit is undone, what it wrote before stays
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1043'])).fields['status'],
        { timeout: 30_000 }
      )
      .toBe('New')
    const after = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1043'])
    expect(after.fields['collection']).toBe(
      'Not answered: the courier did not answer, or is not connected yet.'
    )
    // And the failure is written down, Open
    await expect
      .poll(
        async () =>
          (await failuresSince(page.request, url, 'Book a courier collection', since)).map(
            (row) => row.fields['status']
          ),
        { timeout: 30_000 }
      )
      .toEqual(['Open'])
  } finally {
    await ari.dispose()
    for (const row of await failuresSince(page.request, url, 'Book a courier collection', since)) {
      await page.request.delete(`${url}/api/tables/failures/records/${row.id}`)
    }
    await page.request.patch(`${url}/api/tables/orders/records/${order.id}`, {
      data: { fields: { status: 'New', collection: null } },
    })
  }
}

/** APP-TEMPLATE-AUTOMATIONS-120 — AUT-38 */
async function expectRunsSearched(page: Page, url: string): Promise<void> {
  const since = Date.now() - 1000
  const email = 'search.runs@example.com'
  const sale = { email, total: 30, items: 2 }
  try {
    // One sale becomes an order and is given its way out; another fails on its channel
    expect((await sendSale(url, { ...sale, ref: 'BC-7241', channel: 'Web shop' })).status).toBe(200)
    expect((await sendSale(url, { ...sale, ref: 'BC-7242', channel: 'Pop-up' })).status).toBe(500)
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).some(
            (run) => run.automationName === 'choose-delivery' && run.status === 'completed'
          ),
        { timeout: 30_000 }
      )
      .toBe(true)

    await page.goto(`${url}/runs`)
    const search = page.getByRole('searchbox', { name: 'Search runs' })
    const rows = page.getByRole('table', { name: 'Runs' }).locator('tbody tr')
    const [captured, wayOut] = ['New sale → order', 'New order → how it leaves']
    await expect(rows.filter({ hasText: captured }).first()).toBeVisible()
    // By a workflow's name: only its own runs are left
    await search.fill('choose-delivery')
    await expect(rows.filter({ hasText: captured })).toHaveCount(0)
    await expect(rows.filter({ hasText: wayOut }).first()).toBeVisible()
    // By the words of an error: the failed run is found, and no run that ended well
    await search.fill('Invalid option')
    await expect(rows.filter({ hasText: wayOut })).toHaveCount(0)
    await expect(rows.filter({ hasText: captured }).first()).toContainText('Failed')
    await expect(rows.filter({ hasText: 'Succeeded' })).toHaveCount(0)
  } finally {
    // The failure is filed once its own workflow has run: wait for it, then put the seed back
    const filed = () => failuresSince(page.request, url, 'New sale → order', since)
    await expect.poll(async () => (await filed()).length, { timeout: 30_000 }).toBeGreaterThan(0)
    for (const row of await filed()) {
      await page.request.delete(`${url}/api/tables/failures/records/${row.id}`)
    }
    await removeOrders(page.request, url, 'BC-7241')
    for (const buyer of (await listRecords(page.request, url, 'buyers')).filter(
      (r) => r.fields['email'] === email
    )) {
      await page.request.delete(`${url}/api/tables/buyers/records/${buyer.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-122 — AUT-39 */
async function expectOrderFoldersOpenedOverSsh(page: Page, url: string): Promise<void> {
  // Until the file server is set up, a night stops as a success and stamps no order
  const quiet = await runByHand(page.request, url, 'open-order-folders')
  expect(quiet.status).toBe('skipped')
  expect(
    (await listRecords(page.request, url, 'orders')).filter((r) => r.fields['folder_opened_at'])
  ).toHaveLength(0)

  // The scaffold lists the four values to set; its connection pins the server by its host key
  const files = await startFileServer('birch')
  const scaffold = await scaffoldTemplate({ demo: false })
  const listed = await readFile(join(scaffold.dir, '.env.example'), 'utf8')
  for (const name of Object.keys(files.env)) expect(listed, name).toContain(`${name}=`)
  const file = join(scaffold.dir, 'config', 'connections', 'shop-files.yaml')
  const connection = await readFile(file, 'utf8')
  expect(connection).toContain('hostKeyFingerprint: $env.SHOP_FILES_FINGERPRINT')
  // The server stands on a local port, not on SSH's own
  await writeFile(file, connection.replace(/^( +)(host: .*)$/m, `$1$2\n$1port: ${files.port}`))
  const server = await startCliWithConfigFile(scaffold.configPath, {
    port: 0,
    dataDir: scaffold.dataDir,
    env: {
      ...serverEnv(scaffold.dataDir),
      ...files.env,
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${files.port}`,
    },
  })
  const lou = await apiAs(server.url, LOU)
  try {
    // It runs every night at 02:00, and nothing else starts it
    const nightly = (await listWorkflows(lou, server.url)).find(
      (w) => w.name === 'open-order-folders'
    )
    expect(nightly?.triggers.map((t) => [t.type, t.label])).toEqual([
      ['cron', 'Schedule · daily 02:00'],
    ])

    // A wholesale order taken, one too big to be taken without an admin, and a web-shop one
    for (const [ref, channel, total] of [
      ['BC-7310', 'Wholesale', 120],
      ['BC-7311', 'Wholesale', 1200],
      ['BC-7312', 'Web shop', 40],
    ] as const) {
      const typed = await lou.post('/api/tables/orders/records', {
        data: { fields: { order_ref: ref, channel, total, items: 4, status: 'New' } },
      })
      expect(typed.status(), ref).toBe(201)
    }
    const read = async (ref: string) =>
      (await recordBy(lou, server.url, 'orders', ['order_ref', ref])).fields
    await expect
      .poll(async () => (await read('BC-7311'))['status'], { timeout: 30_000 })
      .toBe('Awaiting approval')

    // One command reaches the file server, the reference its one quoted argument after `--`
    expect((await runByHand(lou, server.url, 'open-order-folders')).status).toBe('completed')
    expect(files.commands).toEqual(["/srv/shop/bin/open-order-folder -- 'BC-7310'"])
    // The order says when its folder was opened, and the two others have none
    expect(writtenJustNow((await read('BC-7310'))['folder_opened_at'])).toBe(true)
    expect((await read('BC-7311'))['folder_opened_at'] ?? null).toBeNull()
    expect((await read('BC-7312'))['folder_opened_at'] ?? null).toBeNull()

    // The next night opens none again
    expect((await runByHand(lou, server.url, 'open-order-folders')).status).toBe('completed')
    expect(files.commands).toHaveLength(1)
  } finally {
    await lou.dispose()
    await server.cleanup()
    await scaffold.cleanup()
    await files.close()
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-006: Workflows and their runs', () => {
  const shop: { url: string; close: () => Promise<void> } = {
    url: '',
    close: async () => undefined,
  }

  test.beforeAll(async () => {
    // The shop: its order feed at /orders.json, and its home page at /; the operator's web
    // search at /search, and the page it finds
    const receiver = await startReceiver((path) => {
      if (path.startsWith('/search')) {
        return { contentType: 'application/json', body: searchResults(shop.url) }
      }
      if (path === '/companies/desk-and-co') {
        return { contentType: 'text/html; charset=utf-8', body: COMPANY_PAGE }
      }
      if (path.startsWith('/orders.json')) {
        return { contentType: 'application/json', body: JSON.stringify({ orders: shopFeed }) }
      }
      if (path === '/') return { contentType: 'text/html; charset=utf-8', body: SHOP_PAGE }
      if (path === '/mill/feed.xml') {
        return { contentType: 'application/rss+xml', body: millFeedDocument() }
      }
      return undefined
    })
    shop.url = receiver.url
    shop.close = receiver.close
    outside.received = receiver.received
  })

  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    SHOP_URL: shop.url,
    SHOP_API_KEY: SHOP_KEY,
    SHOP_FEED_URL: `${shop.url}/orders.json`,
    SHOP_PAGE_URL: `${shop.url}/`,
    SUPPLIER_FEED_URL: `${shop.url}/mill/feed.xml`,
    SOVRIUM_SEARCH_URL: shop.url,
    // The courier's client is set and nobody has connected it, so a booking fails
    COURIER_API_URL: `${shop.url}/courier`,
    COURIER_CLIENT_ID: 'birch-courier-client',
    COURIER_CLIENT_SECRET: 'birch-courier-client-secret-0123',
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${new URL(shop.url).port}`,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test.afterAll(async () => {
    await shop.close()
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-024: AUT-01 · capture-order runs its three steps in order, the condition, the order written and the branches, each kept in the run',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou signed in, capture-order on
      // WHEN: the shop sends a large market-stall sale
      // THEN: its run completes with skipTestOrders, createOrder and route, in that order
      await expectCaptureOrderSteps(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-025: AUT-03 · the order webhook writes each of the five values of the shop body into the order, stamped with its arrival time',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the order webhook with its token
      // WHEN: the shop sends BC-7202, a wholesale sale of 37.40 euros for 2 items
      // THEN: the order holds the email, total, items and channel sent, received a moment ago
      await expectWebhookBodyBecomesOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-026: AUT-04 · morning-digest is on, scheduled every day at 08:00',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the workflows of the template
      // WHEN: Lou reads morning-digest
      // THEN: it is active on one schedule, daily at 08:00
      await expectDigestScheduled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-027: AUT-05 · the shop test sale stops at the condition as a stop, not an error, and writes no order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the order webhook
      // WHEN: the shop sends a sale marked test
      // THEN: the run ends skipped before createOrder, and no order BC-7203 exists
      await expectTestSaleStopsAtCondition(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-028: AUT-06 · the branches route by channel: a market-stall sale is Packed, a web-shop sale takes no branch and stays New',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: two small sales, one from the market stall and one from the web shop
      // WHEN: capture-order runs for each
      // THEN: the first took the market-stall branch and is Packed, the second took none and is New
      await expectBranchesByChannel(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-029: AUT-11 · the digest counts back one day from the moment it runs, and keeps the count and the sum of the orders since then',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded orders
      // WHEN: Lou runs morning-digest by hand
      // THEN: its date step starts one day before the run, and the digest kept counts and sums the orders since
      await expectDigestCountsBackOneDay(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-030: AUT-13 · notify-warehouse, once switched on in its file, sends a web-shop order to the warehouse address as JSON',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded, notify-warehouse switched on, WAREHOUSE_WEBHOOK_URL and WAREHOUSE_API_KEY set
      // WHEN: the shop sends a web-shop sale
      // THEN: the warehouse receives its reference, items and email
      await expectWarehouseCalledOnceSwitchedOn()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-031: AUT-15 · a sale of 200 euros or more runs the email to the owner, and a smaller one sends none',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a web-shop sale of 320 euros and one of 19.90 euros
      // WHEN: capture-order runs for each
      // THEN: the first ran tellOwner in the large-order branch, the second did not take that branch
      await expectLargeSaleEmailsOwner(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-032: AUT-20 · Run history lists a run under its workflow, trigger and status, and a row opens it step by step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sale the shop sent
      // WHEN: Lou opens Run history and clicks the run
      // THEN: the row reads New sale, Webhook, Succeeded, and the console shows its steps
      await expectRunHistoryOpensARun(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-033: AUT-21 · the admin re-runs a run of capture-order, and a second run of the same sale completes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a completed run of capture-order
      // WHEN: Lou replays it
      // THEN: a new run completes, and the sale has two runs
      await expectRunReRun(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-034: AUT-22 · log-failure is on as the failure handler, and a run that fails is written to Failures by its workflow label, with the error, the attempts and the run id',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's failure handler and its seeded open failure
      // WHEN: the shop sends a sale from "Pop-up shop", a channel the Orders table refuses, so capture-order fails
      // THEN: Failures gains an Open row naming "New sale → order", the error refusing the channel, at least one attempt and the run's id, and no order was written
      await expectFailureHandler(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-035: AUT-26 · the Workflows page shows each workflow by its label, file, trigger and state, and tells how to switch one on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the workflows the template ships
      // WHEN: Lou opens Workflows
      // THEN: capture-order, morning-digest and log-failure read On, notify-warehouse reads Off, and the page says how to switch one on
      await expectWorkflowsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-036: AUT-28 · the webhook token and the warehouse address are variables the scaffold lists, and a wrong token is refused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, and the seeded copy booted with its token
      // WHEN: its .env.example is read, and a sale is sent with another token
      // THEN: both variables are listed, and the sale is answered 401
      await expectTokenIsAVariable(app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-037: AUT-02 · the template adds a workflow that checks the shop order feed every 15 minutes and writes only the orders it has not seen',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares poll-shop-orders on a schedule over the birch-shop connection
      // WHEN: Lou runs it by hand twice on a feed of two orders, then once more after a third appears
      // THEN: it is on a schedule, the third order is written once, and no order of the feed twice
      await expectShopFeedPolled(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-038: AUT-07 · the template waits ten minutes before texting the owner about a large order, until 10:00 Paris time two days after an order is Shipped before asking for a review, and writes an imported list one order a second',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: text-owner with its ten-minute wait, ask-for-review with its wait until a computed instant, and import-orders with its queue step
      // WHEN: a 240 euro sale arrives, BC-1041 is marked Shipped, then a CSV of two orders is posted with the token
      // THEN: the text waits ten minutes, the review run waits until 10:00 Paris time two days on, and the import lasts a second per line
      await expectReviewRequestWaits(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-039: AUT-08 · the template loops over the lines of a sale and writes one order line per item',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares order_lines and a loop in capture-order
      // WHEN: the shop sends a sale with two lines
      // THEN: two order lines carry the two items
      await expectOneLinePerItem(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-040: AUT-09 · the template adds a packing-label workflow that capture-order calls, its answer written to the order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where capture-order calls packing-label
      // WHEN: the shop sends a web-shop sale
      // THEN: packing-label completes, and the order keeps the label it answered
      await expectPackingLabelFromCalledWorkflow(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-041: AUT-10 · the template holds a wholesale sale of 1,000 euros or more for the admin to approve before the order is written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where capture-order asks for an approval above 1,000 euros
      // WHEN: a wholesale sale of 1,500 euros arrives
      // THEN: its run waits for approval and no order is written yet
      await expectLargeWholesaleWaitsForApproval(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-042: AUT-12 · the template adds a code step to capture-order that writes a packing note counting the items of the order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders carry packing_note and capture-order a code step
      // WHEN: a sale of four items arrives
      // THEN: its packing note reads Pack 4 items
      await expectPackingNoteFromCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-043: AUT-14 · the template keeps a running order number between runs and gives each new order the next one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where capture-order reads and writes a counter in the state store
      // WHEN: two sales arrive one after the other
      // THEN: the second order sequence is the first plus one
      await expectSequenceKeptBetweenRuns(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-044: AUT-16 · the template adds a workflow that texts the owner over the Twilio connection, whose variables the scaffold lists',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares text-owner and the Twilio connection
      // WHEN: Lou reads the workflows and the scaffold .env.example
      // THEN: text-owner starts on a new record, and TWILIO_ACCOUNT_SID and OWNER_PHONE are listed
      await expectOwnerTextedOverTwilio(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-045: AUT-17 · the template adds a check-shop-page workflow that reads the shop home page as text, its title and its words',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares check-shop-page with a readPage step on the shop home page
      // WHEN: Lou runs it by hand
      // THEN: its readShopPage step completed with the page title and its text, the script never run
      await expectShopPageChecked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-046: AUT-18 · the template keeps an English translation of the notes of a sale in a notes_en field the AI fills, beside the original',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders carry an ai-translate notes_en field read from notes
      // WHEN: a sale arrives with notes in French
      // THEN: the order keeps the English notes the AI wrote
      await expectNotesTranslated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-047: AUT-19 · the template adds an import-orders webhook that turns a CSV of orders into one order per line',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares import-orders with a file step
      // WHEN: a CSV of two orders is posted with the token
      // THEN: BC-7219 and BC-7220 are orders
      await expectCsvOfOrdersBecomesOrders(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-048: AUT-23 · the template holds a burst of sales past a threshold for review, and its notes tell how to release them with sovrium automations held',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, where capture-order declares flood protection
      // WHEN: its capture-order file and its notes are read
      // THEN: the workflow declares floodProtection, and the notes name sovrium automations held with --release
      await expectBurstHeldForReview()
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-049: AUT-24 · the template tells, in the scaffold notes, how to try a changed workflow on a preview before the live one changes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the preview note
      // WHEN: its notes are read
      // THEN: it names sovrium preview
      await expectPreviewExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-050: AUT-25 · the template tells, in the scaffold notes, how to bring back an earlier version of a workflow from the config history',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the history note
      // WHEN: its notes are read
      // THEN: it names the .sovrium/history directory
      await expectHistoryExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-051: AUT-27 · the template lets the admin run capture-order by hand on a test sale of her own, which stops at the condition and writes no order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where capture-order takes a manual trigger beside its webhook
      // WHEN: Lou runs it by hand on a sale marked test
      // THEN: the run answers skipped, and no order BC-7299 is written
      await expectSampleSaleRunByHand(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-052: the template keeps each workflow in a file of its own, named after it, and the app lists them all',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template scaffolded
      // WHEN: the files of config/automations are read, and Lou lists the workflows
      // THEN: each file is named after its workflow, and the list holds the same workflows
      await expectOneFilePerWorkflow(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-053: AUT-30 · the template gives each wholesale order to someone of the team, Lou or Ari, to follow up',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders carry an owner and capture-order assigns wholesale orders
      // WHEN: a wholesale sale arrives
      // THEN: its owner is Lou or Ari
      await expectWholesaleOrderAssigned(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-091: AUT-11 · the template zips the two text lists of a card-reader basket into its order lines, one SKU with its quantity each',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where capture-order zips skus and quantities with a lineItems step
      // WHEN: the market stall card reader sends a basket as two comma-separated lists
      // THEN: the order has two lines, NB-A5-DOT for 2 and PEN-FINE-BLK for 5
      await expectBasketZippedIntoLines(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-094: AUT-14 · the morning digest reads the paper mill RSS feed and lists, in New from the mill, only the items it has not listed before',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: SUPPLIER_FEED_URL on the mill feed, which holds two new papers
      // WHEN: Lou runs morning-digest by hand, then once more
      // THEN: the first digest lists both papers in supplier_news, and the second lists neither
      await expectSupplierFeedInDigest(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-095: AUT-11 · the template formats its figures for people: the packing label writes the channel in capitals and the item count with its noun, and the digest headline the order count and the sum in euros',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: packing-label with uppercase and pluralize, morning-digest with pluralize and formatCurrency
      // WHEN: a 3-item Web shop sale and a 1-item Market stall sale arrive, then Lou runs morning-digest by hand with both in the day
      // THEN: the labels read "BC-7226 · WEB SHOP · 3 items" and "BC-7227 · MARKET STALL · 1 item", and the headline "<n> orders for €<sum>"
      await expectFiguresFormattedForPeople(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-108: AUT-33 · the week's orders are written to a CSV file every Friday, or when the admin asks on the Exports page, one line per order, kept on an export that says how many it holds",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, the admin, and the orders of the last seven days
      // WHEN: she presses Export the week's orders now and opens the new export
      // THEN: it says how many orders it holds, and its CSV has a header and one line for each
      await expectWeekExportedAsCsv(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-109: AUT-34 · orders-to-chat, once switched on, posts the orders still to pack to the team chat, signed with an HMAC-SHA256 of its text under CHAT_SIGNING_SECRET, and posts nothing when none waits',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded, orders-to-chat switched on, the chat a local receiver
      // WHEN: it runs with no order, then with two New orders and one Packed
      // THEN: the first run posts nothing; the second posts one message naming the two, whose
      // X-Birch-Signature is the HMAC of its text; the scaffold lists both variables
      await expectOrdersPostedToChatSigned()
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-110: AUT-35 · the weekly export is confidential, its run keeping its outline and none of the buyers' addresses it read, and the shop feed is polled one run at a time",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: export-orders, which reads the week's orders with their buyers' addresses
      // WHEN: Lou runs it by hand and opens its run
      // THEN: the run keeps its five steps by name, no output and no address; poll-shop-orders
      // declares a limit of one run at a time
      await expectExportRunKeepsNoAddress(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-111: AUT-36 · a member who presses Look up on the web on a buyer has the company searched through the search service of the operator, the page found summed up by the AI, and the summary kept on the buyer with its source',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: SOVRIUM_SEARCH_URL on a local search service, an AI provider, and Desk & Co
      // WHEN: Ari, a member, presses Look up on the web in the buyer's drawer
      // THEN: one search names Desk & Co; the buyer keeps the summary, the page's address and
      // the date, and reads them once opened again
      await expectBuyerLookedUpOnTheWeb(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-114: AUT-37 · a courier booking that fails is undone back to its commit: the order it had marked Packed is New again, the Not answered line stays, and the failure is Open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the courier's client set but not connected, and BC-1043, New
      // WHEN: Ari, a member, books its collection
      // THEN: the run fails on its last step; the order is New again and reads Not answered;
      // Failures gains one Open row under the workflow's label
      await expectFailedBookingRolledBackToItsCommit(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-120: AUT-38 · a search box above Run history finds the runs of one workflow by its name, and a failed run by its error',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, the admin, a sale that became an order and one that failed on its channel
      // WHEN: she types choose-delivery, then Invalid option, in Search runs
      // THEN: only the runs of choose-delivery are listed, then only the failed ones
      await expectRunsSearched(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-122: AUT-39 · every night, open-order-folders opens a folder for each wholesale order taken, once, with a command it runs on the shop's file server over SSH, the server's key pinned, and does nothing until that server is set up",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the seeded copy with no file server, then the scaffold with a local SSH server
      // WHEN: a night runs on each, with a wholesale order taken, one Awaiting approval and a
      // web-shop one on the second, then a second night
      // THEN: the first stops as a success; the second runs one command, for the order taken, and
      // stamps it; the third runs none
      await expectOrderFoldersOpenedOverSsh(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-AUT-REGRESSION: the workflows the template ships run, branch, retry and leave a trace',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-024: the steps of capture-order', async () => {
        await expectCaptureOrderSteps(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-025: the webhook body becomes the order', async () => {
        await expectWebhookBodyBecomesOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-026: the morning schedule', async () => {
        await expectDigestScheduled(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-027: a test sale stops at the condition', async () => {
        await expectTestSaleStopsAtCondition(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-028: branches by channel', async () => {
        await expectBranchesByChannel(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-029: the digest counts back one day', async () => {
        await expectDigestCountsBackOneDay(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-030: the warehouse call, switched on', async () => {
        await expectWarehouseCalledOnceSwitchedOn()
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-031: the email to the owner', async () => {
        await expectLargeSaleEmailsOwner(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-032: Run history opens a run', async () => {
        await expectRunHistoryOpensARun(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-033: a run re-run', async () => {
        await expectRunReRun(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-034: the failure handler', async () => {
        await expectFailureHandler(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-035: the Workflows page', async () => {
        await expectWorkflowsPage(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-036: the token is a variable', async () => {
        await expectTokenIsAVariable(url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-037: adds a workflow that checks the shop order feed every 15 minutes and writes only the orders it has not seen', async () => {
        await expectShopFeedPolled(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-038: waits ten minutes before texting the owner, until 10:00 Paris time two days after an order is Shipped, and writes an imported list one order a second', async () => {
        await expectReviewRequestWaits(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-039: loops over the lines of a sale and writes one order line per item', async () => {
        await expectOneLinePerItem(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-040: adds a packing-label workflow that capture-order calls, its answer written to the order', async () => {
        await expectPackingLabelFromCalledWorkflow(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-041: holds a wholesale sale of 1,000 euros or more for the admin to approve before the order is written', async () => {
        await expectLargeWholesaleWaitsForApproval(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-042: adds a code step to capture-order that writes a packing note counting the items of the order', async () => {
        await expectPackingNoteFromCode(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-043: keeps a running order number between runs and gives each new order the next one', async () => {
        await expectSequenceKeptBetweenRuns(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-044: adds a workflow that texts the owner over the Twilio connection, whose variables the scaffold lists', async () => {
        await expectOwnerTextedOverTwilio(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-045: adds a check-shop-page workflow that reads the shop home page as text, its title and its words', async () => {
        await expectShopPageChecked(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-046: keeps an English translation of the notes of a sale in a notes_en field the AI fills, beside the original', async () => {
        await expectNotesTranslated(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-047: adds an import-orders webhook that turns a CSV of orders into one order per line', async () => {
        await expectCsvOfOrdersBecomesOrders(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-048: holds a burst of sales past a threshold for review, and its notes tell how to release them with sovrium automations held', async () => {
        await expectBurstHeldForReview()
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-051: lets the admin run capture-order by hand on a test sale of her own, which stops at the condition and writes no order', async () => {
        await expectSampleSaleRunByHand(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-052: keeps each workflow in a file of its own, named after it, and the app lists them all', async () => {
        await expectOneFilePerWorkflow(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-053: gives each wholesale order to someone of the team, Lou or Ari, to follow up', async () => {
        await expectWholesaleOrderAssigned(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-094: the digest lists only what is new in the mill feed', async () => {
        await expectSupplierFeedInDigest(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-091: zips the two text lists of a card-reader basket into its order lines, one SKU with its quantity each', async () => {
        await expectBasketZippedIntoLines(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-095: formats the packing label and the digest headline for people', async () => {
        await expectFiguresFormattedForPeople(page, url)
      })

      await test.step("APP-TEMPLATE-AUTOMATIONS-108: the week's orders as a CSV file", async () => {
        await expectWeekExportedAsCsv(page, url)
      })

      // Reboot: the scaffold, with orders-to-chat switched on
      await test.step('APP-TEMPLATE-AUTOMATIONS-109: the orders to pack, posted to the chat and signed', async () => {
        await expectOrdersPostedToChatSigned()
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-110: the export run keeps no address', async () => {
        await expectExportRunKeepsNoAddress(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-111: a buyer looked up on the web', async () => {
        await expectBuyerLookedUpOnTheWeb(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-114: a failed booking undone back to its commit', async () => {
        await expectFailedBookingRolledBackToItsCommit(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-120: the runs searched', async () => {
        await expectRunsSearched(page, url)
      })

      // Reboot: the scaffold, with the shop's file server set up
      await test.step('APP-TEMPLATE-AUTOMATIONS-122: a folder for each wholesale order', async () => {
        await expectOrderFoldersOpenedOverSsh(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-AUTOMATIONS-049, 050
    }
  )
})
