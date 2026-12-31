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
  SEEDED_TABLES,
  apiAs,
  expectDrawerToShow,
  failuresSince,
  listRecords,
  openedDrawer,
  recordBy,
  scaffoldFile,
  signIn,
  startReceiver,
  useSeededTemplate,
  userIdOf,
  writtenJustNow,
} from './birch'
import type { ReceivedRequest } from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: working on workflows together (area COL)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-008)
 * Rows: docs/user-stories/template-apps/automations/stories.md, COL-01 to COL-07
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

/** The warehouse the workflows call, standing in as a local receiver; `down` answers every call 503. */
const warehouse: { url: string; received: readonly ReceivedRequest[]; down: boolean } = {
  url: '',
  received: [],
  down: false,
}

/** What the warehouse says of an order it is asked about. */
const WAREHOUSE_STATUS = 'Packed, leaves tonight'

/** The key the warehouse connection sends. */
const WAREHOUSE_KEY = 'birch-warehouse-key-together-0123'

/** The OAuth client of the shop's own calendar project. */
const CALENDAR_CLIENT_ID = 'birch-calendar.apps.googleusercontent.com'

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-061 — COL-01 */
async function expectTeamSharesTheRecords(page: Page, url: string): Promise<void> {
  const ari = await apiAs(url, ARI)
  try {
    // Lou and Ari read the same orders, digests and failures
    for (const [table, count] of SEEDED_TABLES) {
      expect(await listRecords(page.request, url, table), `${table} for Lou`).toHaveLength(count)
      expect(await listRecords(ari, url, table), `${table} for Ari`).toHaveLength(count)
    }

    // Ari marks the open failure resolved, and Lou reads it resolved
    const open = (await listRecords(ari, url, 'failures')).find(
      (f) => f.fields['status'] === 'Open'
    )
    expect(open).toBeDefined()
    try {
      const resolved = await ari.patch(`${url}/api/tables/failures/records/${open?.id}`, {
        data: { fields: { status: 'Resolved' } },
      })
      expect(resolved.status()).toBe(200)
      const seen = (await listRecords(page.request, url, 'failures')).find((f) => f.id === open?.id)
      expect(seen?.fields['status']).toBe('Resolved')
    } finally {
      await page.request.patch(`${url}/api/tables/failures/records/${open?.id}`, {
        data: { fields: { status: 'Open' } },
      })
    }
  } finally {
    await ari.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-062 — COL-02 */
async function expectSharedWarehouseConnection(page: Page, url: string): Promise<void> {
  // The warehouse is one connection, declared once and shared by the workflows
  const response = await page.request.get(`${url}/api/admin/connections`)
  const body = (await response.json()) as { connections: readonly { name: string }[] }
  expect(body.connections.map((c) => c.name)).toContain('warehouse')
}

/** The packer the template adds as a viewer (APP-TEMPLATE-AUTOMATIONS-090). */
const NOA = 'noa.levi@birchandco.example'

/** APP-TEMPLATE-AUTOMATIONS-090 — COL-03 */
async function expectViewerAsksForAccess(url: string): Promise<void> {
  const [noa, lou] = [await apiAs(url, NOA), await apiAs(url, LOU)]
  try {
    // Noa, who only reads the orders, asks to become a member
    const asked = await noa.post('/api/auth/access-requests', {
      data: { kind: 'role', role: 'member', note: 'I pack the orders on Saturdays now' },
    })
    expect(asked.status()).toBe(202)
    const { id } = (await asked.json()) as { readonly id: string }
    // Lou, the admin, approves it
    expect((await lou.post(`/api/auth/access-requests/${id}/approve`)).status()).toBe(200)
    // Noa's next request is judged as a member
    const session = (await (await noa.get('/api/auth/get-session')).json()) as {
      readonly user?: { readonly role?: string }
    }
    expect(session.user?.role).toBe('member')
  } finally {
    // Noa reads the orders as a viewer again, since the criteria share this app
    await lou.post('/api/auth/admin/set-role', {
      data: { userId: await userIdOf(url, NOA), role: 'viewer' },
    })
    await noa.dispose()
    await lou.dispose()
  }
}

/** APP-TEMPLATE-AUTOMATIONS-099 — COL-01 */
async function expectMemberStartsASharedWorkflow(page: Page, url: string): Promise<void> {
  const ari = await apiAs(url, ARI)
  try {
    // Ari, a member, lists the workflows she may start herself: the resend, not the admin's
    const listed = await ari.get(`${url}/api/automations`)
    expect(listed.status()).toBe(200)
    const names = ((await listed.json()) as readonly { readonly name: string }[]).map((w) => w.name)
    expect(names).toContain('resend-to-warehouse')
    expect(names).not.toContain('capture-order')
    expect(names).not.toContain('log-failure')

    // She runs it on BC-1044, and the warehouse receives the order
    const before = warehouse.received.length
    const order = await recordBy(ari, url, 'orders', ['order_ref', 'BC-1044'])
    const started = await ari.post(`${url}/api/automations/resend-to-warehouse/trigger`, {
      data: { recordId: order.id },
    })
    expect(started.status()).toBeLessThan(300)
    await expect.poll(() => warehouse.received.length, { timeout: 30_000 }).toBeGreaterThan(before)
    expect(warehouse.received.at(-1)?.body).toMatchObject({ ref: 'BC-1044', resent: true })
  } finally {
    await ari.dispose()
  }

  // Lou, the admin, reads Ari's run in the run history, under the workflow's label
  await page.goto(`${url}/runs`)
  await expect(page.getByRole('heading', { level: 1, name: 'Run history' })).toBeVisible()
  await expect(page.locator('[aria-label="Runs"]').first()).toContainText(
    'Resend an order to the warehouse'
  )
}

/** APP-TEMPLATE-AUTOMATIONS-112 — COL-04 */
async function expectCourierIsOneConnection(page: Page, url: string): Promise<void> {
  // The courier is one OAuth 2.0 connection of the app, on the shop's own client
  const response = await page.request.get(`${url}/api/admin/connections`)
  const body = (await response.json()) as { connections: readonly { name: string }[] }
  expect(body.connections.filter((c) => c.name === 'courier')).toHaveLength(1)
  const status = await page.request.get(`${url}/api/connections/courier/status`)
  expect(status.status()).toBe(200)
  expect(await status.json()).toMatchObject({ name: 'courier', type: 'oauth2', connected: false })
  // The scaffold lists the client to set, and the booking names the connection, no credential
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('COURIER_CLIENT_ID=')
  expect(env).toContain('COURIER_CLIENT_SECRET=')
  expect(await scaffoldFile('config/automations/book-courier.yaml')).toMatch(
    /connection:\s*courier\b/
  )
}

/** APP-TEMPLATE-AUTOMATIONS-113 — COL-05 */
async function expectCourierConnectedFromALink(page: Page, url: string): Promise<void> {
  // Lou asks for a link the courier's account manager opens to connect the team's account
  const asked = await page.request.post(`${url}/api/connections/courier/credential-requests`, {
    data: { expiresIn: '48h' },
  })
  expect(asked.status()).toBe(201)
  const link = (await asked.json()) as { url: string; replacesConnected: boolean }
  expect(link.replacesConnected).toBe(false)
  const { pathname, search } = new URL(link.url)
  // Opened with no session of the app, it shows a page naming the app and the connection
  const outsider = await request.newContext({ baseURL: url })
  try {
    const opened = await outsider.get(`${pathname}${search}`, { maxRedirects: 0 })
    expect(opened.status()).toBe(200)
    const body = await opened.text()
    expect(body).toContain('birch-and-co')
    expect(body).toContain('courier')
    expect(body).toMatch(/<form[^>]*method="post"/i)
  } finally {
    await outsider.dispose()
  }
  // A member cannot hand out such a link
  const ari = await apiAs(url, ARI)
  try {
    const refused = await ari.post('/api/connections/courier/credential-requests', {
      data: { expiresIn: '48h' },
    })
    expect(refused.status()).toBe(404)
  } finally {
    await ari.dispose()
  }
}

/** The label Failures files an ask that failed under. */
const ASK_LABEL = 'Ask the warehouse where an order is'

/** Ari, a member, opens an order and presses Ask the warehouse; the toast says where to read on. */
async function askTheWarehouse(page: Page, url: string, id: string, ref: string): Promise<void> {
  await page.context().clearCookies()
  await signIn(page, url, ARI)
  await page.goto(`${url}/orders?record=${id}`)
  await expectDrawerToShow(openedDrawer(page), ref)
  await openedDrawer(page).getByRole('button', { name: 'Ask the warehouse' }).click()
  await expect(
    page.getByText(/^Asked\. Reopen the order: Warehouse last asked shows when/).first()
  ).toBeVisible()
}

/** Put an order and Lou's session back, since the criteria share this app. */
async function forgetTheAnswer(page: Page, url: string, id: string): Promise<void> {
  await page.context().clearCookies()
  await signIn(page, url, LOU)
  await page.request.patch(`${url}/api/tables/orders/records/${id}`, {
    data: { fields: { warehouse_answer: null, warehouse_asked_at: null } },
  })
}

/** APP-TEMPLATE-AUTOMATIONS-117 — COL-06 */
async function expectWarehouseAnswersOnTheOrder(page: Page, url: string): Promise<void> {
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1041'])
  const id = String(order.id)
  try {
    // BC-1041 carries an older answer, from before the warehouse packed it
    await page.request.patch(`${url}/api/tables/orders/records/${id}`, {
      data: {
        fields: {
          warehouse_answer: 'The warehouse says: not received yet',
          warehouse_asked_at: '2026-01-05T09:00:00.000Z',
        },
      },
    })
    const before = warehouse.received.length
    await askTheWarehouse(page, url, id, 'BC-1041')

    // The warehouse is asked about that order, over its connection
    await expect.poll(() => warehouse.received.length, { timeout: 30_000 }).toBe(before + 1)
    expect(warehouse.received.at(-1)?.path).toBe('/orders/BC-1041')
    expect(warehouse.received.at(-1)?.headers['authorization']).toBe(`Bearer ${WAREHOUSE_KEY}`)

    // Its answer takes the place of the old one, dated now, and the whole team reads it
    const answer = `The warehouse says: ${WAREHOUSE_STATUS}`
    const read = async (): Promise<Readonly<Record<string, unknown>>> =>
      (await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1041'])).fields
    await expect
      .poll(async () => (await read())['warehouse_answer'], { timeout: 30_000 })
      .toBe(answer)
    expect(writtenJustNow((await read())['warehouse_asked_at'])).toBe(true)
    await page.goto(`${url}/orders?record=${id}`)
    await expectDrawerToShow(openedDrawer(page), answer)
  } finally {
    await forgetTheAnswer(page, url, id)
  }
}

/** APP-TEMPLATE-AUTOMATIONS-118 — COL-06 */
async function expectSilentWarehouseSaysSo(page: Page, url: string): Promise<void> {
  const since = Date.now() - 1000
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1042'])
  const id = String(order.id)
  warehouse.down = true
  try {
    // BC-1042 carries an older answer when the warehouse's system goes down
    await page.request.patch(`${url}/api/tables/orders/records/${id}`, {
      data: {
        fields: {
          warehouse_answer: 'The warehouse says: not received yet',
          warehouse_asked_at: '2026-01-05T09:00:00.000Z',
        },
      },
    })
    await askTheWarehouse(page, url, id, 'BC-1042')

    // The run fails, and Failures files it under the workflow's label, Open
    await expect
      .poll(
        async () =>
          (await failuresSince(page.request, url, ASK_LABEL, since)).map(
            (row) => row.fields['status']
          ),
        { timeout: 60_000 }
      )
      .toEqual(['Open'])
    // The order says the warehouse did not answer, dated now, in place of the old answer
    const line = 'Not answered: the warehouse did not answer.'
    const { fields } = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1042'])
    expect(fields['warehouse_answer']).toBe(line)
    expect(writtenJustNow(fields['warehouse_asked_at'])).toBe(true)
    await page.goto(`${url}/orders?record=${id}`)
    await expectDrawerToShow(openedDrawer(page), line)
  } finally {
    warehouse.down = false
    await forgetTheAnswer(page, url, id)
    for (const row of await failuresSince(page.request, url, ASK_LABEL, since)) {
      await page.request.delete(`${url}/api/tables/failures/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-121 — COL-07 */
async function expectEachPersonConnectsHerCalendar(page: Page, url: string): Promise<void> {
  const [ari, noa] = [await apiAs(url, ARI), await apiAs(url, NOA)]
  try {
    // Ari, a member, finds Connect my calendar on the Orders page; Noa, a viewer, does not
    await page.context().clearCookies()
    await signIn(page, url, ARI)
    await page.goto(`${url}/orders`)
    await expect(page.getByRole('link', { name: 'Connect my calendar' })).toHaveAttribute(
      'href',
      '/api/connections/calendar/authorize'
    )
    expect(await (await noa.get('/orders')).text()).not.toContain('Connect my calendar')

    // The calendar holds one account per person, and Ari has not given his yet
    const status = await ari.get('/api/connections/calendar/status')
    expect(status.status()).toBe(200)
    expect(await status.json()).toMatchObject({
      name: 'calendar',
      type: 'oauth2',
      connected: false,
    })

    // The link sends him to his provider's consent, on the shop's own client, to come back here
    const consent = await ari.get('/api/connections/calendar/authorize', { maxRedirects: 0 })
    expect(consent.status()).toBe(302)
    const asked = new URL(consent.headers()['location'] ?? '')
    expect(asked.hostname).toBe('accounts.google.com')
    expect(asked.searchParams.get('client_id')).toBe(CALENDAR_CLIENT_ID)
    expect(asked.searchParams.get('redirect_uri')).toMatch(
      /\/api\/connections\/calendar\/callback$/
    )
    // …which a connection the whole team shares, like the courier, refuses him
    const shared = await ari.get('/api/connections/courier/authorize', { maxRedirects: 0 })
    expect(shared.status()).toBe(404)
  } finally {
    await ari.dispose()
    await noa.dispose()
    await page.context().clearCookies()
    await signIn(page, url, LOU)
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-008: Working on workflows together', () => {
  const receiver: { close: () => Promise<void> } = { close: async () => undefined }

  test.beforeAll(async () => {
    // It takes the orders posted to it, and answers where one is when asked by its reference
    const started = await startReceiver((path) => {
      if (warehouse.down) return { status: 503, contentType: 'text/plain', body: 'Down' }
      if (path.startsWith('/orders/')) {
        return {
          contentType: 'application/json',
          body: JSON.stringify({ status: WAREHOUSE_STATUS }),
        }
      }
      return undefined
    })
    warehouse.url = started.url
    warehouse.received = started.received
    receiver.close = started.close
  })

  const app = useSeededTemplate(() => ({
    WAREHOUSE_WEBHOOK_URL: `${warehouse.url}/orders`,
    WAREHOUSE_API_KEY: WAREHOUSE_KEY,
    COURIER_API_URL: `${warehouse.url}/courier`,
    COURIER_CLIENT_ID: 'birch-courier-client',
    COURIER_CLIENT_SECRET: 'birch-courier-client-secret-0123',
    GOOGLE_CALENDAR_CLIENT_ID: CALENDAR_CLIENT_ID,
    GOOGLE_CALENDAR_CLIENT_SECRET: 'birch-calendar-client-secret-0123',
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `127.0.0.1:${new URL(warehouse.url).port}`,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test.afterAll(async () => {
    await receiver.close()
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-061: COL-01 · the admin and the member read the same orders, digests and failures, and a failure the member resolves reads resolved for the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou, the admin, and Ari, a member
      // WHEN: both read the three tables, and Ari marks the open failure Resolved
      // THEN: they read the same records, and Lou reads the failure Resolved
      await expectTeamSharesTheRecords(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-062: COL-02 · the template declares the warehouse as one connection, shared by the workflows that call it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares a warehouse connection
      // WHEN: Lou lists the connections of the app
      // THEN: the warehouse is one of them
      await expectSharedWarehouseConnection(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-090: COL-03 · the template adds Noa, a viewer who reads the orders, and lets her ask Lou, the admin, for the member role, which Lou approves',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, whose seed adds Noa as a viewer and auth.yaml declares role requests
      // WHEN: Noa asks for the member role and Lou approves
      // THEN: the request is accepted and approved, and Noa's next request is judged as a member
      await expectViewerAsksForAccess(app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-099: COL-01 · a member lists the workflows she may start, the warehouse resend among them and none of the admin's, runs it on BC-1044, and the admin reads her run under its label",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the warehouse set up, Ari a member and Lou the admin
      // WHEN: Ari lists the workflows she may start and runs resend-to-warehouse on BC-1044
      // THEN: the list holds resend-to-warehouse but not capture-order or log-failure, the warehouse receives BC-1044, and Lou's run history shows "Resend an order to the warehouse"
      await expectMemberStartsASharedWorkflow(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-112: COL-04 · the template declares the courier as one OAuth 2.0 connection on the shop's own client, whose variables the scaffold lists, named by the workflow that books a collection",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the courier's client set, nobody having connected it yet
      // WHEN: Lou reads the connections, and the scaffold is read
      // THEN: courier is one of them, an OAuth 2.0 one not yet connected; the scaffold lists its
      // client id and secret, and book-courier names the connection
      await expectCourierIsOneConnection(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-113: COL-05 · the admin, and not a member, makes a link the courier opens without an account to connect the team, a page naming the app and the connection',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the courier not connected, Lou the admin and Ari a member
      // WHEN: Lou asks for a link good for 48 hours, someone with no account opens it, and Ari
      // asks for one too
      // THEN: the page names birch-and-co and courier and holds a form to go on; Ari is answered 404
      await expectCourierConnectedFromALink(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-117: COL-06 · a member who presses Ask the warehouse on an order is told where to read on, and once she reopens it the answer of the warehouse is there, dated now, in place of the old one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the warehouse set up, and BC-1041 with an older answer
      // WHEN: Ari, a member, presses Ask the warehouse on it and opens it again
      // THEN: the warehouse is asked about BC-1041 with its key, and the order reads what it says
      await expectWarehouseAnswersOnTheOrder(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-118: COL-06 · when the warehouse does not answer, asking it fails into Failures under its label, and the order says it was not answered, dated now, in place of the old answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the warehouse answering 503, and BC-1042 with an older answer
      // WHEN: Ari, a member, presses Ask the warehouse on it
      // THEN: one Open failure is filed, and the order reads Not answered
      await expectSilentWarehouseSaysSo(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-121: COL-07 · the template adds a calendar connection each member signs in to with an account of their own, from the Orders page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the calendar's client set, Ari a member and Noa a viewer, nobody connected yet
      // WHEN: Ari opens Orders and follows Connect my calendar
      // THEN: he is sent to the provider's consent on the shop's client, which the courier, one
      // connection for the whole team, refuses him; Noa is offered no such link
      await expectEachPersonConnectsHerCalendar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-COL-REGRESSION: the team works the same records',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-061: the same records for the team', async () => {
        await expectTeamSharesTheRecords(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-099: a member starts a workflow the team shares', async () => {
        await expectMemberStartsASharedWorkflow(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-062: declares the warehouse as one connection, shared by the workflows that call it', async () => {
        await expectSharedWarehouseConnection(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-112: declares the courier as one connection', async () => {
        await expectCourierIsOneConnection(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-113: a link connects the courier', async () => {
        await expectCourierConnectedFromALink(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-117: the warehouse answers on the order', async () => {
        await expectWarehouseAnswersOnTheOrder(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-118: a warehouse that does not answer', async () => {
        await expectSilentWarehouseSaysSo(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-121: each member connects a calendar of their own', async () => {
        await expectEachPersonConnectsHerCalendar(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-090: adds Noa, a viewer who reads the orders, and lets her ask Lou, the admin, for the member role, which Lou approves', async () => {
        await expectViewerAsksForAccess(url)
      })
    }
  )
})
