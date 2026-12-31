/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ARI,
  LOU,
  apiAs,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  listRuns,
  openedDrawer,
  recordBy,
  rowOpener,
  runDetail,
  signIn,
  useSeededTemplate,
} from './birch'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: an order opened in place (area REC)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-004)
 * Rows: docs/user-stories/template-apps/automations/stories.md, REC-01 to REC-03
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-017 — REC-01 */
async function expectOrderEditedInItsDrawer(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/orders`)
  await rowOpener(dataGrid(page), 'order_ref', 'BC-1042').click()

  // The drawer shows the order, at its own address
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'BC-1042')
  await expect(page).toHaveURL(/[?&]record=/)

  // A note saved in the drawer is written to the order
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1042'])
  await drawer.locator('[name="notes"]').fill('Gift wrap, the buyer called.')
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  try {
    await expect
      .poll(
        async () =>
          (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1042'])).fields['notes']
      )
      .toBe('Gift wrap, the buyer called.')
  } finally {
    // Put the order back, so the other criteria sharing this app read the seed
    await page.request.patch(`${url}/api/tables/orders/records/${order.id}`, {
      data: { fields: { notes: order.fields['notes'] ?? null } },
    })
  }
}

/** APP-TEMPLATE-AUTOMATIONS-018 — REC-02 */
async function expectResendButtonStartsWorkflow(page: Page, url: string): Promise<void> {
  // The button on the order starts the warehouse workflow for that order
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1044'])
  const clicked = await page.request.post(
    `${url}/api/tables/orders/records/${order.id}/buttons/resend_to_warehouse`
  )
  expect(clicked.status()).toBeLessThan(300)
  await expect
    .poll(async () =>
      (await listRuns(page.request, url)).some(
        (run) => run.automationName === 'resend-to-warehouse'
      )
    )
    .toBe(true)
}

/** Noa, the packer the seed adds as a viewer. */
const NOA = 'noa.levi@birchandco.example'

/** What the order reads after a press while the warehouse is not set up. */
const NOT_SENT =
  'Not sent: the warehouse is not set up yet. An admin sets WAREHOUSE_WEBHOOK_URL and WAREHOUSE_API_KEY.'

/** Every run of the resend workflow, as the admin reads them. */
const resendRuns = async (admin: APIRequestContext, url: string) =>
  (await listRuns(admin, url)).filter((run) => run.automationName === 'resend-to-warehouse')

/** APP-TEMPLATE-AUTOMATIONS-100 — REC-02 */
async function expectResendSaysWarehouseNotSetUp(page: Page, url: string): Promise<void> {
  // The copy booted here has no warehouse: WAREHOUSE_WEBHOOK_URL and WAREHOUSE_API_KEY are unset
  const lou = await apiAs(url, LOU)
  const noa = await apiAs(url, NOA)
  const order = await recordBy(lou, url, 'orders', ['order_ref', 'BC-1041'])
  try {
    // Nobody has asked the warehouse about BC-1041 yet
    expect(order.fields['warehouse_answer'] ?? '').toBe('')
    const failuresBefore = (await listRecords(lou, url, 'failures')).length
    const runsBefore = new Set((await resendRuns(lou, url)).map((run) => run.id))

    // Ari, a member, opens the order and presses its button
    await page.context().clearCookies()
    await signIn(page, url, ARI)
    await page.goto(`${url}/orders?record=${order.id}`)
    await expectDrawerToShow(openedDrawer(page), 'BC-1041')
    const pressedAt = Date.now()
    await openedDrawer(page).getByRole('button', { name: 'Resend to warehouse' }).click()

    // The run succeeds, and what it answers says nothing was sent
    await expect
      .poll(
        async () =>
          (await resendRuns(lou, url)).find((run) => !runsBefore.has(run.id))?.status ?? '',
        { timeout: 30_000 }
      )
      .toBe('completed')
    const run = (await resendRuns(lou, url)).find((r) => !runsBefore.has(r.id))
    const answer = (await runDetail(lou, url, String(run?.id))).steps.find(
      (step) => step.name === 'answer'
    )
    expect(JSON.stringify(answer?.output)).toContain(
      'Nothing sent: the warehouse is not set up yet.'
    )

    // Opened again, the order says why nothing was sent and what an admin sets
    await page.goto(`${url}/orders?record=${order.id}`)
    await expectDrawerToShow(openedDrawer(page), NOT_SENT)
    // …dated by the press
    const asked = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1041'])
    expect(asked.fields['warehouse_answer']).toBe(NOT_SENT)
    const askedAt = Date.parse(String(asked.fields['warehouse_asked_at']))
    expect(Math.abs(askedAt - pressedAt)).toBeLessThan(60_000)

    // Nothing broke, so the team's Failures gets no row for it
    expect(await listRecords(lou, url, 'failures')).toHaveLength(failuresBefore)

    // Noa, a viewer, reads the order without what the warehouse answered
    const read = await noa.get(`/api/tables/orders/records/${order.id}`)
    expect(read.status()).toBe(200)
    const { fields } = (await read.json()) as { fields: Readonly<Record<string, unknown>> }
    expect(fields['order_ref']).toBe('BC-1041')
    expect(Object.keys(fields)).not.toContain('warehouse_answer')
    expect(Object.keys(fields)).not.toContain('warehouse_asked_at')
  } finally {
    // Put the order and Lou's session back, since the criteria share this app
    await lou.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { warehouse_answer: null, warehouse_asked_at: null } },
    })
    await lou.dispose()
    await noa.dispose()
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

/** The failures the team reads, one line each. */
const failureCount = async (admin: APIRequestContext, url: string): Promise<number> =>
  (await listRecords(admin, url, 'failures')).length

/** APP-TEMPLATE-AUTOMATIONS-123 — REC-03 */
async function expectUnsetServicesSayWhy(page: Page, url: string): Promise<void> {
  // The copy booted here has no calendar, warehouse, courier or web search set up
  const lou = await apiAs(url, LOU)
  const ari = await apiAs(url, ARI)
  const order = await recordBy(lou, url, 'orders', ['order_ref', 'BC-1043'])
  const buyer = await recordBy(lou, url, 'buyers', ['email', 'buying@deskandco.example'])
  const failuresBefore = await failureCount(lou, url)
  try {
    // Ari, a member, asks each of the four: the run succeeds, and says nothing was done and why
    for (const [workflow, recordId, told, variable] of [
      [
        'book-follow-up-call',
        order.id,
        'Nothing booked: the calendar is not set up yet.',
        'GOOGLE_CALENDAR_CLIENT_ID',
      ],
      [
        'ask-warehouse',
        order.id,
        'Nothing asked: the warehouse is not set up yet.',
        'WAREHOUSE_WEBHOOK_URL',
      ],
      [
        'book-courier',
        order.id,
        'Nothing booked: the courier is not set up yet.',
        'COURIER_CLIENT_ID',
      ],
      [
        'look-up-buyer',
        buyer.id,
        'Nothing looked up: the web search is not set up yet.',
        'SOVRIUM_SEARCH_URL',
      ],
    ] as const) {
      const asked = await ari.post(`/api/automations/${workflow}/trigger`, { data: { recordId } })
      expect(asked.status(), workflow).toBe(200)
      const run = (await asked.json()) as { status: string; output?: { message?: string } }
      expect(run.status, workflow).toBe('completed')
      expect(run.output?.message, workflow).toContain(told)
      expect(run.output?.message, workflow).toContain(`An admin sets ${variable}`)
    }

    // Nothing was booked: the order is still New, with no call, and says what was not asked
    const { fields } = await recordBy(lou, url, 'orders', ['order_ref', 'BC-1043'])
    expect(fields['status']).toBe('New')
    expect(fields['call_booked_at'] ?? null).toBeNull()
    expect(fields['warehouse_answer']).toBe(
      'Not asked: the warehouse is not set up yet. An admin sets WAREHOUSE_WEBHOOK_URL and WAREHOUSE_API_KEY.'
    )
    const courierLine =
      'Not asked: the courier is not set up yet. An admin sets COURIER_CLIENT_ID and COURIER_CLIENT_SECRET.'
    expect(fields['collection']).toBe(courierLine)
    // …and the buyer keeps no summary and no date
    const kept = await recordBy(lou, url, 'buyers', ['email', 'buying@deskandco.example'])
    expect(kept.fields['about'] ?? null).toBeNull()
    expect(kept.fields['looked_up_at'] ?? null).toBeNull()

    // On the order itself he reads the courier's line, and pressing Book a follow-up call tells
    // him what an empty Follow-up call means
    await page.context().clearCookies()
    await signIn(page, url, ARI)
    await page.goto(`${url}/orders?record=${order.id}`)
    await expectDrawerToShow(openedDrawer(page), courierLine)
    await openedDrawer(page).getByRole('button', { name: 'Book a follow-up call' }).click()
    await expect(
      page.getByText(/^Asked\. Reopen the order\..*the calendar is not set up yet/).first()
    ).toBeVisible()

    // Nothing broke, so the team's Failures gets no row for any of them
    expect(await failureCount(lou, url)).toBe(failuresBefore)
  } finally {
    // Put the order and Lou's session back, since the criteria share this app
    await lou.patch(`/api/tables/orders/records/${order.id}`, {
      data: { fields: { warehouse_answer: null, warehouse_asked_at: null, collection: null } },
    })
    await lou.dispose()
    await ari.dispose()
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-004: An order opened in place', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-017: REC-01 · a row of the Orders grid opens the order in a drawer, and a note saved there is written to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou on the Orders page
      // WHEN: she opens BC-1042 and saves a note in its drawer
      // THEN: the drawer shows the order at its own address, and the note is written
      await expectOrderEditedInItsDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-018: REC-02 · the template adds a Resend to warehouse button to an order that starts a workflow sending it to the warehouse',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where orders carry a resend_to_warehouse button and its workflow
      // WHEN: Lou presses it on BC-1044
      // THEN: a run of resend-to-warehouse starts
      await expectResendButtonStartsWorkflow(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-100: REC-02 · until the warehouse is set up, a member who presses Resend to warehouse reads on the order that nothing was sent and what an admin sets, and no failure is written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted without WAREHOUSE_WEBHOOK_URL and WAREHOUSE_API_KEY
      // WHEN: Ari, a member, presses Resend to warehouse on BC-1041 and opens the order again
      // THEN: the order says nothing was sent and which variables an admin sets, the run
      // succeeds, Failures gets no row, and Noa, a viewer, does not read the answer
      await expectResendSaysWarehouseNotSetUp(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-123: REC-03 · a member who books a follow-up call, asks the warehouse, books the courier or looks a buyer up before that service is set up is told nothing was done and what an admin sets, and no failure is written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted with no calendar, warehouse, courier or web search
      // WHEN: Ari, a member, asks for each on BC-1043 or on the buyer Desk & Co
      // THEN: each run succeeds and names the variable an admin sets; the order stays New with no
      // call booked and says what was not asked, the buyer keeps nothing, Failures gets no row
      await expectUnsetServicesSayWhy(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-REC-REGRESSION: an order opens in place and an edit there is written',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-017: an order edited in its drawer', async () => {
        await expectOrderEditedInItsDrawer(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-018: adds a Resend to warehouse button to an order that starts a workflow sending it to the warehouse', async () => {
        await expectResendButtonStartsWorkflow(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-100: a resend with no warehouse says so on the order', async () => {
        await expectResendSaysWarehouseNotSetUp(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-123: a service not set up yet says so', async () => {
        await expectUnsetServicesSayWhy(page, url)
      })
    }
  )
})
