/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, userAccessInsert } from '@/specs/fixtures'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a live subscription that follows the subscriber's CURRENT grant
 * (US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009, DEC-243).
 *
 * The handshake resolves the caller's access: the table read grant, the readable columns, and the
 * row-level rule's context. The contract: a change to the grant closes the subscriber's live
 * connections (WebSocket close code `REALTIME_TRANSPORT_CONFIG.grantChangedCloseCode`, an SSE
 * stream simply ends), so the client reconnects and is judged again at the handshake; and a grant
 * changed outside the engine's own doors is caught by a periodic re-judgement every
 * `grantRecheckIntervalMs`.
 *
 * A connection is also bounded by the SESSION it opened with (DEC-245): when that
 * session ends — signed out, revoked, expired, or deleted outside the engine —
 * the connection is closed with `REALTIME_TRANSPORT_CONFIG.sessionEndedCloseCode`
 * (a reconnect would be refused, so the client signs in again rather than
 * retrying), and the connections of the person's OTHER sessions stay open.
 * Removing someone from the organisation, deleting a group and renaming a group
 * close the affected connections at once, as adding or removing a group member
 * does.
 *
 * Most specs open the stream as the subscriber in the page, then sign the page
 * in as the admin who withdraws the grant — the open stream keeps the
 * subscriber's identity, as a real client's would. A spec in which the
 * subscriber herself signs out gives the admin a browser context of his own.
 */

/** Open a WebSocket subscription in the page and record every frame and the close code. */
const openWebSocketSink = async (page: Page, table: string): Promise<void> => {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { wsFrames: string; wsCloseCode: number | undefined }
    sink.wsFrames = ''
    sink.wsCloseCode = undefined
    const url = `${location.origin.replace(/^http/, 'ws')}/api/tables/${tableName}/subscribe`
    const socket = new WebSocket(url)
    socket.addEventListener('message', (event) => {
      sink.wsFrames += `${String(event.data)}\n`
    })
    socket.addEventListener('close', (event) => {
      sink.wsCloseCode = event.code
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
    })
  }, table)
}

const webSocketFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as { wsFrames: string }).wsFrames)

const webSocketCloseCode = (page: Page) =>
  page.evaluate(() => (window as unknown as { wsCloseCode: number | undefined }).wsCloseCode)

/** Open an SSE subscription in the page and record every byte, and whether the stream ended. */
const openSseSink = async (page: Page, table: string): Promise<void> => {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { sseEvents: string; sseEnded: boolean }
    sink.sseEvents = ''
    sink.sseEnded = false
    const response = await fetch(`/api/tables/${tableName}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done) {
          sink.sseEnded = true
          return
        }
        sink.sseEvents += decoder.decode(value)
      }
    })()
  }, table)
}

const sseEvents = (page: Page) =>
  page.evaluate(() => (window as unknown as { sseEvents: string }).sseEvents)

const sseEnded = (page: Page) =>
  page.evaluate(() => (window as unknown as { sseEnded: boolean }).sseEnded)

/** The WebSocket close code a subscriber receives when their grant changed. */
const GRANT_CHANGED_CLOSE_CODE = 4001

/** The WebSocket close code a subscriber receives when the session the socket opened with has ended. */
const SESSION_ENDED_CLOSE_CODE = 4401

/**
 * A second browser context on the same server, signed in as `credentials` —
 * another person at another desk, or the same person on another device. The
 * caller closes it.
 */
const openSignedInContext = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** The id of the group (team) the app declares under `name`, read by an admin. */
const groupId = async (
  request: { readonly get: (url: string) => Promise<{ json: () => Promise<unknown> }> },
  name: string
): Promise<string> => {
  const listed = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
    readonly teams: readonly { readonly id: string; readonly name: string }[]
  }
  const team = listed.teams.find((candidate) => candidate.name === name)
  expect(team, `group ${name} is declared`).toBeDefined()
  return team!.id
}

/**
 * Nadia listens to the visit of the depot she manages in the page and, in a
 * second tab, to the roster listing her. The desk lead then takes her off the
 * depot's managers and off the roster: both sockets close at the next
 * re-check, and the later edit of either record reaches neither tab.
 */
const expectClosedOnceHerRecordsLeave = async (fixtures: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly lead: { readonly email: string; readonly password: string }
  readonly createAuthenticatedUser: (person: {
    readonly email: string
    readonly password: string
    readonly name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly signIn: (credentials: {
    readonly email: string
    readonly password: string
  }) => Promise<unknown>
}): Promise<void> => {
  const { page, request, lead, createAuthenticatedUser, signIn } = fixtures
  const nadia = { email: 'nadia@depots.example', password: 'Pass123!', name: 'Nadia Night' }
  const { user } = await createAuthenticatedUser(nadia)
  await signIn(lead)
  const save = async (table: string, fields: Record<string, unknown>, id?: string) => {
    const path = `/api/tables/${table}/records`
    const saved =
      id === undefined
        ? await request.post(path, { data: { fields } })
        : await request.patch(`${path}/${id}`, { data: { fields } })
    expect(saved.status(), `${table} ${JSON.stringify(fields)}`).toBe(id === undefined ? 201 : 200)
    return String(((await saved.json()) as { readonly id: string | number }).id)
  }
  const depot = await save('depots', { name: 'Lille', managers: [user.id] })
  const visit = await save('visits', { title: 'Boiler inspection', depot })
  const roster = await save('rosters', { title: 'Week 41', crew: [user.id] })

  // GIVEN: one socket per table, both opened as Nadia
  await signIn(nadia)
  await page.goto('/')
  const secondTab = await page.context().newPage()
  try {
    await secondTab.goto('/')
    await openWebSocketSink(page, 'visits')
    await openWebSocketSink(secondTab, 'rosters')
    await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
    await expect.poll(() => webSocketFrames(secondTab)).toContain('"type":"subscribed"')

    // AND (control): an edit of each record reaches her
    await signIn(lead)
    await save('visits', { title: 'Boiler inspection, 9 am' }, visit)
    await save('rosters', { title: 'Week 41, first draft' }, roster)
    await expect.poll(() => webSocketFrames(page)).toContain('Boiler inspection, 9 am')
    await expect.poll(() => webSocketFrames(secondTab)).toContain('Week 41, first draft')

    // WHEN: she leaves the depot's managers and the roster's crew
    await save('depots', { managers: [] }, depot)
    await save('rosters', { crew: [] }, roster)

    // THEN: within the re-check interval both sockets close with the grant-changed code
    for (const tab of [page, secondTab]) {
      await expect
        .poll(() => webSocketCloseCode(tab), { timeout: 70_000, intervals: [1000] })
        .toBe(GRANT_CHANGED_CLOSE_CODE)
    }

    // AND: a later edit of either record reaches neither
    await save('visits', { title: 'Boiler inspection, moved to Friday' }, visit)
    await save('rosters', { title: 'Week 41, final' }, roster)
    expect(await webSocketFrames(page)).not.toContain('moved to Friday')
    expect(await webSocketFrames(secondTab)).not.toContain('Week 41, final')
  } finally {
    await secondTab.close()
  }
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009: a live subscription follows the subscriber’s current grant', () => {
  const shiftBoardApp = {
    name: 'shift-board',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'shifts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'site', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'member'], create: ['admin'] },
      },
    ],
  }

  const clientDeskApp = {
    name: 'client-desk-live',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }] as const,
      roles: [{ name: 'customer-admin' }],
      scopeTables: ['clients'],
    },
    tables: [
      {
        id: 2,
        name: 'clients',
        primaryKey: { type: 'text' as const, field: 'id' as const },
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
      {
        id: 3,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'client_id', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'customer-admin'], create: ['admin'] },
        rowLevelPermissions: {
          read: {
            when: {
              field: 'client_id',
              operator: 'in' as const,
              value: '$currentUser.assignments.clients',
            },
          },
        },
      },
      {
        id: 4,
        name: 'depots',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'managers', type: 'user' as const, allowMultiple: true },
        ],
        permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
      },
      {
        // A visit is read by the managers listed on its depot
        id: 5,
        name: 'visits',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'depot',
            type: 'relationship' as const,
            relatedTable: 'depots',
            relationType: 'many-to-one' as const,
          },
        ],
        permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
        rowLevelPermissions: {
          read: {
            when: {
              field: 'depot.managers',
              operator: 'contains' as const,
              value: '$currentUser.id',
            },
          },
        },
      },
      {
        // A roster is read by the people it lists
        id: 6,
        name: 'rosters',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'crew', type: 'user' as const, allowMultiple: true },
        ],
        permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
        rowLevelPermissions: {
          read: {
            when: { field: 'crew', operator: 'contains' as const, value: '$currentUser.id' },
          },
        },
      },
    ],
  }

  /** A board only the night crew — a declared group — may read. */
  const crewBoardApp = {
    name: 'crew-board',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }] as const,
      groups: [{ name: 'night-crew', description: 'Staff rostered on night shifts' }],
    },
    tables: [
      {
        id: 1,
        name: 'shifts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'site', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'group:night-crew'], create: ['admin'] },
      },
    ],
  }

  test(
    'APP-REALTIME-068: a WebSocket subscriber whose role is demoted is disconnected with the grant-changed code and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a shift board members read, and Nadia, a member, listening to it over a WebSocket
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin({ email: 'planner@shifts.example', password: 'Admin123!' })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift posted while she is a member reaches her
      await signIn({ email: 'planner@shifts.example', password: 'Admin123!' })
      const before = await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
      })
      expect(before.status()).toBe(201)
      await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')

      // WHEN: the planner demotes her to viewer, a role the board does not admit
      const demotion = await request.post('/api/auth/admin/set-role', {
        data: { userId: nadia.id, role: 'viewer' },
      })
      expect(demotion.status()).toBe(200)

      // THEN: her socket is closed with the grant-changed code, promptly
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000 })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a shift posted afterwards never reaches her
      const after = await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
      })
      expect(after.status()).toBe(201)
      expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
    }
  )

  test(
    'APP-REALTIME-069: an SSE subscriber whose role is demoted has the stream ended at once and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: the same board, and Nadia listening to it over Server-Sent Events
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin({ email: 'planner@shifts.example', password: 'Admin123!' })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await page.goto('/')
      await openSseSink(page, 'shifts')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // AND (control): a shift posted while she is a member reaches her
      await signIn({ email: 'planner@shifts.example', password: 'Admin123!' })
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
      })
      await expect.poll(() => sseEvents(page)).toContain('Lille depot, early shift')

      // WHEN: the planner demotes her to viewer
      const demotion = await request.post('/api/auth/admin/set-role', {
        data: { userId: nadia.id, role: 'viewer' },
      })
      expect(demotion.status()).toBe(200)

      // THEN: her stream ends promptly — well inside the stream's own bounded lifetime
      await expect.poll(() => sseEnded(page), { timeout: 5000 }).toBe(true)

      // AND: a shift posted afterwards never reaches her
      const after = await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
      })
      expect(after.status()).toBe(201)
      expect(await sseEvents(page)).not.toContain('Roubaix depot, night shift')

      // AND: were her client to reconnect, the handshake now refuses her as for a missing table
      await signIn({ email: 'nadia@shifts.example', password: 'Pass123!' })
      expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(404)
    }
  )

  test(
    'APP-REALTIME-070: a WebSocket subscriber who is banned is disconnected with the session-ended code and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Nadia, a member, listening to the shift board over a WebSocket
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin({ email: 'planner@shifts.example', password: 'Admin123!' })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): her socket carries the board's changes
      await signIn({ email: 'planner@shifts.example', password: 'Admin123!' })
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')

      // WHEN: the planner bans her account
      const ban = await request.post('/api/auth/admin/ban-user', { data: { userId: nadia.id } })
      expect(ban.status()).toBe(200)

      // THEN: a ban ends every session of the account, so her socket is closed with the
      // session-ended code, promptly — a reconnect would be refused, not re-judged
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000 })
        .toBe(SESSION_ENDED_CLOSE_CODE)

      // AND: a shift posted afterwards never reaches her
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
    }
  )

  test(
    'APP-REALTIME-071: a WebSocket subscriber whose user_access grant is removed outside the engine is disconnected at the next grant re-check',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: Alice, who administers the Acme client through a user_access grant only,
      // listening to Acme's tickets over a WebSocket
      await startServerWithSchema(clientDeskApp)
      await createAuthenticatedAdmin({ email: 'desk.lead@acme.example', password: 'Admin123!' })
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        userAccessInsert('postgres', {
          userId: alice.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
      ])
      await page.goto('/')
      await openWebSocketSink(page, 'tickets')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): an Acme ticket reaches her
      await signIn({ email: 'desk.lead@acme.example', password: 'Admin123!' })
      await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Acme invoice export fails', client_id: 'c1' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Acme invoice export fails')

      // WHEN: an operator removes her grant directly in the database — no engine door is involved
      await executeQuery(`DELETE FROM system.user_access WHERE user_id = '${alice.id}'`)

      // THEN: within the re-check interval her socket is closed with the grant-changed code
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a later Acme ticket never reaches her
      await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Acme SSO certificate expires Friday', client_id: 'c1' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Acme SSO certificate expires Friday')
    }
  )

  test(
    'APP-REALTIME-133: a WebSocket subscriber whose record leaves a read rule using contains on a list, or one following a relationship, is disconnected with the grant-changed code at the next re-check and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: visits read by the managers of their depot and rosters read by
      // the people they list, and Nadia listening to both over a WebSocket
      const lead = { email: 'desk.lead@acme.example', password: 'Admin123!' }
      await startServerWithSchema(clientDeskApp)
      await createAuthenticatedAdmin(lead)

      // WHEN: the desk lead takes her off the depot's managers and the roster
      // THEN: both sockets close, and the later edits reach neither
      await expectClosedOnceHerRecordsLeave({
        page,
        request,
        lead,
        createAuthenticatedUser,
        signIn,
      })
    }
  )

  test(
    'APP-REALTIME-072: a refused subscription handshake answers exactly as a missing table, even when the grant store cannot be read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the client desk, and Bruno, a member with no grant on its tickets
      await startServerWithSchema(clientDeskApp)
      await createAuthenticatedUser({
        email: 'bruno@globex.example',
        password: 'SecurePass123!',
        name: 'Bruno Globex',
      })
      const missing = await request.get('/api/tables/invoices_archive/subscribe/sse')
      expect(missing.status()).toBe(404)

      // WHEN: he asks for the tickets stream
      const refused = await request.get('/api/tables/tickets/subscribe/sse')

      // THEN: the answer is the missing table's, status and body alike
      expect(refused.status()).toBe(404)
      expect(await refused.json()).toEqual(await missing.json())

      // WHEN: the grant store cannot be read during his handshake
      await executeQuery('DROP TABLE system.user_access')
      const failed = await request.get('/api/tables/tickets/subscribe/sse')

      // THEN: still the missing table's answer — never a server error that would say the table exists
      expect(failed.status()).toBe(404)
      expect(await failed.json()).toEqual(await missing.json())
    }
  )

  test(
    'APP-REALTIME-083: a WebSocket subscriber who signs out is disconnected with the session-ended code, while the socket of her other session stays open',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the shift board, its planner at his own desk, and Nadia signed in on her laptop (the page)
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }
      const nadia = { email: 'nadia@shifts.example', password: 'Pass123!' }
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin(planner)
      await createAuthenticatedUser({ ...nadia, name: 'Nadia Night' })
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, planner)
      // AND: Nadia also signed in on her phone — a second session of the same account
      const phoneContext = await openSignedInContext(browser, page, nadia)
      try {
        const phone = await phoneContext.newPage()
        await phone.goto('/')

        // AND: both her devices listen to the board over a WebSocket
        await openWebSocketSink(page, 'shifts')
        await openWebSocketSink(phone, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await expect.poll(() => webSocketFrames(phone)).toContain('"type":"subscribed"')

        // AND (control): a shift the planner posts reaches both devices
        const before = await plannerDesk.request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
        })
        expect(before.status()).toBe(201)
        await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')
        await expect.poll(() => webSocketFrames(phone)).toContain('Lille depot, early shift')

        // WHEN: Nadia signs out on her laptop
        await signOut()

        // THEN: the laptop's socket is closed with the session-ended code, promptly
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(SESSION_ENDED_CLOSE_CODE)

        // AND: the next shift reaches her phone, whose session still stands, and not her laptop
        await plannerDesk.request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
        })
        await expect.poll(() => webSocketFrames(phone)).toContain('Roubaix depot, night shift')
        expect(await webSocketCloseCode(phone)).toBeUndefined()
        expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
      } finally {
        await phoneContext.close()
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-084: an SSE subscriber who signs out has the stream ended at once and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the shift board, its planner at his own desk, and Nadia listening over Server-Sent Events
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin(planner)
      await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, planner)
      try {
        await openSseSink(page, 'shifts')
        await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

        // AND (control): a shift the planner posts reaches her
        await plannerDesk.request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
        })
        await expect.poll(() => sseEvents(page)).toContain('Lille depot, early shift')

        // WHEN: Nadia signs out
        await signOut()

        // THEN: her stream ends promptly — well inside the stream's own bounded lifetime
        await expect.poll(() => sseEnded(page), { timeout: 5000 }).toBe(true)

        // AND: a shift posted afterwards never reaches her
        const after = await plannerDesk.request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
        })
        expect(after.status()).toBe(201)
        expect(await sseEvents(page)).not.toContain('Roubaix depot, night shift')

        // AND: were her client to reconnect, the handshake refuses it for want of a session
        expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(401)
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-085: a WebSocket subscriber whose session expires is disconnected with the session-ended code at the next re-check',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: Nadia, a member, listening to the shift board over a WebSocket
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin({ email: 'planner@shifts.example', password: 'Admin123!' })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift the planner posts reaches her
      await signIn({ email: 'planner@shifts.example', password: 'Admin123!' })
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')

      // WHEN: her session reaches its expiry while the socket is open — nothing else about her changes
      await executeQuery(
        `UPDATE auth.session SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = '${nadia.id}'`
      )

      // THEN: within the re-check interval her socket is closed with the session-ended code
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
        .toBe(SESSION_ENDED_CLOSE_CODE)

      // AND: a later shift never reaches her
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
    }
  )

  test(
    'APP-REALTIME-086: a WebSocket subscriber whose session is deleted outside the engine is disconnected with the session-ended code at the next re-check',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: Sami, a member, listening to the shift board over a WebSocket
      await startServerWithSchema(shiftBoardApp)
      await createAuthenticatedAdmin({ email: 'planner@shifts.example', password: 'Admin123!' })
      const { user: sami } = await createAuthenticatedUser({
        email: 'sami@shifts.example',
        password: 'Pass123!',
        name: 'Sami Swing',
      })
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift the planner posts reaches him
      await signIn({ email: 'planner@shifts.example', password: 'Admin123!' })
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Arras depot, late shift', site: 'Arras' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Arras depot, late shift')

      // WHEN: an operator revokes his sessions directly in the database — no engine door is involved
      await executeQuery(`DELETE FROM auth.session WHERE user_id = '${sami.id}'`)

      // THEN: within the re-check interval his socket is closed with the session-ended code
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
        .toBe(SESSION_ENDED_CLOSE_CODE)

      // AND: a later shift never reaches him
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Douai depot, weekend shift', site: 'Douai' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Douai depot, weekend shift')
    }
  )

  test(
    'APP-REALTIME-087: an SSE reconnect carrying an expired session is refused for want of a session',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Nadia, a member signed in, whose subscription handshake to the shift board succeeds
      await startServerWithSchema(shiftBoardApp)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@shifts.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      const open = await request.get('/api/tables/shifts/subscribe/sse')
      expect(open.status()).toBe(200)

      // WHEN: her session expires, and her client reconnects with the cookie it still holds
      await executeQuery(
        `UPDATE auth.session SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = '${nadia.id}'`
      )
      const reconnect = await request.get('/api/tables/shifts/subscribe/sse')

      // THEN: the handshake refuses it as unauthenticated — the stream is never renewed on a dead session
      expect(reconnect.status()).toBe(401)
    }
  )

  test(
    'APP-REALTIME-088: a WebSocket subscriber removed from the organisation is disconnected with the grant-changed code at once',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a board only the night crew reads, and Nadia, on the night crew, listening to it over a WebSocket
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }
      const nadia = { email: 'nadia@shifts.example', password: 'Pass123!' }
      await startServerWithSchema(crewBoardApp)
      await createAuthenticatedAdmin(planner)
      const { user: nadiaUser } = await createAuthenticatedUser({ ...nadia, name: 'Nadia Night' })
      await signIn(planner)
      const joined = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: await groupId(request, 'night-crew'), userId: nadiaUser.id },
      })
      expect(joined.ok()).toBe(true)
      await signIn(nadia)
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift the planner posts reaches her
      await signIn(planner)
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lille depot, night shift', site: 'Lille' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, night shift')

      // WHEN: the planner removes her from the organisation, which takes her off every group
      const removed = await request.post('/api/auth/organization/remove-member', {
        data: { memberIdOrEmail: nadia.email },
      })
      expect(removed.ok()).toBe(true)

      // THEN: her socket is closed with the grant-changed code, promptly — not at the next re-check
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000 })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a shift posted afterwards never reaches her
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
    }
  )

  test(
    'APP-REALTIME-089: deleting a group disconnects its members’ WebSockets with the grant-changed code at once',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a board only the night crew reads, and Theo, on the night crew, listening to it over a WebSocket
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }
      const theo = { email: 'theo@shifts.example', password: 'Pass123!' }
      await startServerWithSchema(crewBoardApp)
      await createAuthenticatedAdmin(planner)
      const { user: theoUser } = await createAuthenticatedUser({ ...theo, name: 'Theo Relief' })
      await signIn(planner)
      const nightCrew = await groupId(request, 'night-crew')
      const joined = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: nightCrew, userId: theoUser.id },
      })
      expect(joined.ok()).toBe(true)
      await signIn(theo)
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift the planner posts reaches him
      await signIn(planner)
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Lens depot, night shift', site: 'Lens' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Lens depot, night shift')

      // WHEN: the planner deletes the night-crew group, and with it every membership
      const deleted = await request.post('/api/auth/organization/delete-team', {
        data: { teamId: nightCrew },
      })
      expect(deleted.ok()).toBe(true)

      // THEN: his socket is closed with the grant-changed code, promptly — not at the next re-check
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000 })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a shift posted afterwards never reaches him
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Béthune depot, night shift', site: 'Béthune' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Béthune depot, night shift')
    }
  )

  test(
    'APP-REALTIME-090: renaming a group disconnects its members’ WebSockets with the grant-changed code at once, and the reconnect is judged under the new name',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a board only the night crew reads, and Lina, on the night crew, listening to it over a WebSocket
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }
      const lina = { email: 'lina@shifts.example', password: 'Pass123!' }
      await startServerWithSchema(crewBoardApp)
      await createAuthenticatedAdmin(planner)
      const { user: linaUser } = await createAuthenticatedUser({ ...lina, name: 'Lina Late' })
      await signIn(planner)
      const nightCrew = await groupId(request, 'night-crew')
      const joined = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: nightCrew, userId: linaUser.id },
      })
      expect(joined.ok()).toBe(true)
      await signIn(lina)
      await page.goto('/')
      await openWebSocketSink(page, 'shifts')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a shift the planner posts reaches her
      await signIn(planner)
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Arras depot, night shift', site: 'Arras' } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain('Arras depot, night shift')

      // WHEN: the planner renames the group — the board still admits `group:night-crew`, a name no group bears now
      const renamed = await request.post('/api/auth/organization/update-team', {
        data: { teamId: nightCrew, data: { name: 'overnight-crew' } },
      })
      expect(renamed.ok()).toBe(true)

      // THEN: her socket is closed with the grant-changed code, promptly — not at the next re-check
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 5000 })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a shift posted afterwards never reaches her
      await request.post('/api/tables/shifts/records', {
        data: { fields: { title: 'Douai depot, night shift', site: 'Douai' } },
      })
      expect(await webSocketFrames(page)).not.toContain('Douai depot, night shift')

      // AND: her reconnect is judged under the new name, and refused as for a missing table
      await signIn(lina)
      expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(404)
    }
  )

  test(
    'APP-REALTIME-130: a WebSocket subscriber whose stored role becomes one the app does not declare is disconnected at the next grant re-check and receives no later change, as the records API already answers her as for a missing table',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: an agency workspace declaring an editor role, whose projects
      // table carries no permissions block (every declared role but viewer reads it)
      await startServerWithSchema({
        name: 'agency-workspace',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Edits client projects', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'client', type: 'single-line-text' },
              { id: 2, name: 'budget', type: 'decimal' },
            ],
          },
        ],
      })
      const lead = { email: 'lead@agency.example', password: 'AgencyLead123!' }
      await createAuthenticatedAdmin(lead)
      const camille = { email: 'camille@agency.example', password: 'CamillePass123!' }
      const { user } = await createAuthenticatedUser({ ...camille, name: 'Camille Laurent' })

      // AND: Camille, an editor, listening to the projects over a WebSocket
      await executeQuery(`UPDATE auth.user SET role = 'editor' WHERE id = $1`, [user.id])
      expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
      await page.goto('/')
      await openWebSocketSink(page, 'projects')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): a project the lead records reaches her
      await signIn(lead)
      const first = await request.post('/api/tables/projects/records', {
        data: { fields: { client: 'Boulangerie Martin', budget: 4200 } },
      })
      expect(first.status(), await first.text()).toBe(201)
      await expect.poll(() => webSocketFrames(page)).toContain('Boulangerie Martin')

      // WHEN: her stored role becomes one the app does not declare (a role
      // removed from the config after it was assigned), outside any engine door
      await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [user.id])

      // AND (control): the records API now answers her as for a missing table,
      // and so does a new subscription
      await signIn(camille)
      expect((await request.get('/api/tables/projects/records')).status()).toBe(404)
      expect((await request.get('/api/tables/projects/subscribe/sse')).status()).toBe(404)
      await signIn(lead)

      // THEN: within the re-check interval her open socket is closed with the grant-changed code
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a project recorded afterwards never reaches her
      const later = await request.post('/api/tables/projects/records', {
        data: { fields: { client: 'Fromagerie Roux', budget: 1800 } },
      })
      expect(later.status(), await later.text()).toBe(201)
      expect(await webSocketFrames(page)).not.toContain('Fromagerie Roux')
    }
  )

  test(
    'APP-REALTIME-REGRESSION-3: a live subscription is closed when the subscriber’s grant changes',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // Three steps wait on the 30 s grant re-check (up to 70 s each); six boots.
      test.setTimeout(300_000)
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }

      await test.step('Setup: the shift board members read', async () => {
        await startServerWithSchema(shiftBoardApp)
        await createAuthenticatedAdmin(planner)
      })

      await test.step('APP-REALTIME-068: a demoted WebSocket subscriber is disconnected and hears nothing more', async () => {
        const { user: nadia } = await createAuthenticatedUser({
          email: 'nadia@shifts.example',
          password: 'Pass123!',
          name: 'Nadia Night',
        })
        await page.goto('/')
        await openWebSocketSink(page, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(planner)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')
        const demotion = await request.post('/api/auth/admin/set-role', {
          data: { userId: nadia.id, role: 'viewer' },
        })
        expect(demotion.status()).toBe(200)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
      })

      await test.step('APP-REALTIME-069: a demoted SSE subscriber has the stream ended and hears nothing more', async () => {
        const { user: sami } = await createAuthenticatedUser({
          email: 'sami@shifts.example',
          password: 'Pass123!',
          name: 'Sami Swing',
        })
        await page.goto('/')
        await openSseSink(page, 'shifts')
        await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')
        await signIn(planner)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Arras depot, late shift', site: 'Arras' } },
        })
        await expect.poll(() => sseEvents(page)).toContain('Arras depot, late shift')
        const demotion = await request.post('/api/auth/admin/set-role', {
          data: { userId: sami.id, role: 'viewer' },
        })
        expect(demotion.status()).toBe(200)
        await expect.poll(() => sseEnded(page), { timeout: 5000 }).toBe(true)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Douai depot, weekend shift', site: 'Douai' } },
        })
        expect(await sseEvents(page)).not.toContain('Douai depot, weekend shift')
        await signIn({ email: 'sami@shifts.example', password: 'Pass123!' })
        expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(404)
      })

      await test.step('APP-REALTIME-071: a user_access grant removed outside the engine closes the socket at the next re-check', async () => {
        // The client desk replaces the shift board on the same database.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(clientDeskApp)
        await createAuthenticatedAdmin({ email: 'desk.lead@acme.example', password: 'Admin123!' })
        const { user: alice } = await createAuthenticatedUser({
          email: 'alice@acme.example',
          password: 'SecurePass123!',
          name: 'Alice Acme',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
          userAccessInsert('postgres', {
            userId: alice.id,
            tableSlug: 'clients',
            recordIds: ['c1'],
            role: 'customer-admin',
          }),
        ])
        await page.goto('/')
        await openWebSocketSink(page, 'tickets')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn({ email: 'desk.lead@acme.example', password: 'Admin123!' })
        await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Acme invoice export fails', client_id: 'c1' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Acme invoice export fails')
        await executeQuery(`DELETE FROM system.user_access WHERE user_id = '${alice.id}'`)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Acme SSO certificate expires Friday', client_id: 'c1' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Acme SSO certificate expires Friday')
      })

      await test.step('APP-REALTIME-133: a WebSocket subscriber whose record leaves a read rule using contains, or one following a relationship, is disconnected at the next re-check', async () => {
        await expectClosedOnceHerRecordsLeave({
          page,
          request,
          lead: { email: 'desk.lead@acme.example', password: 'Admin123!' },
          createAuthenticatedUser,
          signIn,
        })
      })

      await test.step('APP-REALTIME-072: a refused handshake answers exactly as a missing table, even when grants cannot be read', async () => {
        await createAuthenticatedUser({
          email: 'bruno@globex.example',
          password: 'SecurePass123!',
          name: 'Bruno Globex',
        })
        const missing = await request.get('/api/tables/invoices_archive/subscribe/sse')
        expect(missing.status()).toBe(404)
        const refused = await request.get('/api/tables/tickets/subscribe/sse')
        expect(refused.status()).toBe(404)
        expect(await refused.json()).toEqual(await missing.json())
        await executeQuery('DROP TABLE system.user_access')
        const failed = await request.get('/api/tables/tickets/subscribe/sse')
        expect(failed.status()).toBe(404)
        expect(await failed.json()).toEqual(await missing.json())
      })

      await test.step('APP-REALTIME-106: a WebSocket subscriber whose grant on the one row he may read is removed outside the engine is disconnected at the next grant re-check and receives no later change', async () => {
        // The quote feed replaces the client desk on a fresh database: the step
        // above dropped the grants table.
        await startServerWithSchema(quoteFeedApp, { freshDatabase: true })
        const lucas = await createAuthenticatedViewer({ ...lucasCredentials, name: 'Lucas Roux' })
        await createAuthenticatedAdmin(camilleCredentials)
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference: 'DV-2026-0142', amount: 18_450 } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        const quoteId = String(((await quote.json()) as { readonly id: string | number }).id)
        const grant = await request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: lucas.user.id,
              table_slug: 'quotes',
              record_ids: [quoteId],
              role: 'accounting-read',
            },
          },
        })
        expect(grant.status(), await grant.text()).toBe(201)
        await signIn(lucasCredentials)
        expect((await request.get('/api/tables/quotes/records')).status()).toBe(200)
        await page.goto('/')
        await openWebSocketSink(page, 'quotes')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(camilleCredentials)
        await request.patch(`/api/tables/quotes/records/${quoteId}`, {
          data: { fields: { amount: 18_900 } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain(quoteId)
        await executeQuery(`DELETE FROM system.user_access WHERE user_id = '${lucas.user.id}'`)
        await signIn(lucasCredentials)
        expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
        await signIn(camilleCredentials)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        const framesAtClose = await webSocketFrames(page)
        await request.patch(`/api/tables/quotes/records/${quoteId}`, {
          data: { fields: { amount: 19_250 } },
        })
        expect(await webSocketFrames(page)).toBe(framesAtClose)
        await signIn(lucasCredentials)
        expect((await request.get('/api/tables/quotes/subscribe/sse')).status()).toBe(404)
      })

      await test.step('APP-REALTIME-130: a WebSocket subscriber whose stored role becomes one the app does not declare is disconnected at the next grant re-check and receives no later change, as the records API already answers her as for a missing table', async () => {
        // The agency workspace replaces the quote feed on a fresh database.
        await startServerWithSchema(
          {
            name: 'agency-workspace',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'editor', description: 'Edits client projects', level: 30 }],
            },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'client', type: 'single-line-text' },
                  { id: 2, name: 'budget', type: 'decimal' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const lead = { email: 'lead@agency.example', password: 'AgencyLead123!' }
        await createAuthenticatedAdmin(lead)
        const camille = { email: 'camille@agency.example', password: 'CamillePass123!' }
        const { user } = await createAuthenticatedUser({ ...camille, name: 'Camille Laurent' })
        await executeQuery(`UPDATE auth.user SET role = 'editor' WHERE id = $1`, [user.id])
        expect((await request.get('/api/tables/projects/records')).status()).toBe(200)
        await page.goto('/')
        await openWebSocketSink(page, 'projects')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(lead)
        const first = await request.post('/api/tables/projects/records', {
          data: { fields: { client: 'Boulangerie Martin', budget: 4200 } },
        })
        expect(first.status(), await first.text()).toBe(201)
        await expect.poll(() => webSocketFrames(page)).toContain('Boulangerie Martin')
        await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [user.id])
        await signIn(camille)
        expect((await request.get('/api/tables/projects/records')).status()).toBe(404)
        expect((await request.get('/api/tables/projects/subscribe/sse')).status()).toBe(404)
        await signIn(lead)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        const later = await request.post('/api/tables/projects/records', {
          data: { fields: { client: 'Fromagerie Roux', budget: 1800 } },
        })
        expect(later.status(), await later.text()).toBe(201)
        expect(await webSocketFrames(page)).not.toContain('Fromagerie Roux')
      })

      // The plain-read steps share one boot of the depot rota per engine; each
      // uses its own reader, so one step's change never reaches another's. Both
      // boots report the statements each request runs, for APP-REALTIME-129,
      // which is why the PostgreSQL one is spawned too.
      await test.step('Setup: the depot rota, its rows, and its planner at his own desk', async () => {
        await startServerWithSchema(rotaApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedAdmin(rotaPlanner)
        await executeQuery(seedRota('nadia@rota.example'))
        await page.goto('/')
      })

      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        await test.step('APP-REALTIME-120: a reader demoted through the engine is refused on her very next read, and admitted again once promoted back', async () => {
          const { user: omar } = await createAuthenticatedUser({
            email: 'omar@rota.example',
            password: 'Pass123!',
            name: 'Omar Early',
          })
          expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
          const demotion = await plannerDesk.request.post('/api/auth/admin/set-role', {
            data: { userId: omar.id, role: 'viewer' },
          })
          expect(demotion.status()).toBe(200)
          expect(await nextReadStatus(request, 'shifts')).toBe(404)
          const promotion = await plannerDesk.request.post('/api/auth/admin/set-role', {
            data: { userId: omar.id, role: 'member' },
          })
          expect(promotion.status()).toBe(200)
          expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
        })

        await test.step('APP-REALTIME-121: a reader taken off a group through the engine is refused on her very next read of what the group reads', async () => {
          const { user: lea } = await createAuthenticatedUser({
            email: 'lea@rota.example',
            password: 'Pass123!',
            name: 'Léa Late',
          })
          expect(await nextReadStatus(request, 'night_notes')).toBe(404)
          const nightCrew = await groupId(plannerDesk.request, 'night-crew')
          const joined = await plannerDesk.request.post('/api/auth/organization/add-team-member', {
            data: { teamId: nightCrew, userId: lea.id },
          })
          expect(joined.ok()).toBe(true)
          expect(await readValues(request, 'night_notes', 'note')).toEqual([
            'Gate 3 badge reader is down',
          ])
          const left = await plannerDesk.request.post('/api/auth/organization/remove-team-member', {
            data: { teamId: nightCrew, userId: lea.id },
          })
          expect(left.ok()).toBe(true)
          expect(await nextReadStatus(request, 'night_notes')).toBe(404)
        })

        await test.step('APP-REALTIME-122: a reader banned through the engine has her very next read refused for want of a session', async () => {
          const { user: hugo } = await createAuthenticatedUser({
            email: 'hugo@rota.example',
            password: 'Pass123!',
            name: 'Hugo Relief',
          })
          expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
          const ban = await plannerDesk.request.post('/api/auth/admin/ban-user', {
            data: { userId: hugo.id },
          })
          expect(ban.status()).toBe(200)
          expect(await nextReadStatus(request, 'shifts')).toBe(401)
        })

        await test.step('APP-REALTIME-124: a reader whose sessions are revoked through the engine is refused on her very next read', async () => {
          const { user: ines } = await createAuthenticatedUser({
            email: 'ines@rota.example',
            password: 'Pass123!',
            name: 'Inès Swing',
          })
          expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
          const revoked = await plannerDesk.request.post('/api/auth/admin/revoke-user-sessions', {
            data: { userId: ines.id },
          })
          expect(revoked.status()).toBe(200)
          expect(await nextReadStatus(request, 'shifts')).toBe(401)
        })

        await test.step('APP-REALTIME-125: a session that reaches its expiry, with nothing written, refuses the very next read', async () => {
          const { user: jules } = await createAuthenticatedUser({
            email: 'jules@rota.example',
            password: 'Pass123!',
            name: 'Jules Weekend',
          })
          const expiry = Date.now() + 4000
          await executeQuery(
            `UPDATE auth.session SET expires_at = ${secondsFromNow('postgres', 4)} WHERE user_id = '${jules.id}'`
          )
          expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
          await waitPast(expiry)
          expect(await nextReadStatus(request, 'shifts')).toBe(401)
        })

        await test.step('APP-REALTIME-126: an assignment granted, moved or removed through the engine takes effect on the reader’s very next read', async () => {
          const { user: karim } = await createAuthenticatedUser({
            email: 'karim@rota.example',
            password: 'Pass123!',
            name: 'Karim Dock',
          })
          expect(await nextReadStatus(request, 'incidents')).toBe(404)
          const granted = await plannerDesk.request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: karim.id,
                table_slug: 'depots',
                record_ids: ['lille'],
                role: 'depot-lead',
              },
            },
          })
          expect(granted.status(), await granted.text()).toBe(201)
          const grantId = String(((await granted.json()) as { readonly id: string | number }).id)
          expect(await readValues(request, 'incidents', 'summary')).toEqual([
            'Forklift battery swap overdue',
          ])
          const moved = await plannerDesk.request.patch(
            `/api/tables/user_access/records/${grantId}`,
            { data: { fields: { record_ids: ['roubaix'] } } }
          )
          expect(moved.status(), await moved.text()).toBe(200)
          expect(await readValues(request, 'incidents', 'summary')).toEqual([
            'Loading dock door jammed',
          ])
          const removed = await plannerDesk.request.delete(
            `/api/tables/user_access/records/${grantId}`
          )
          expect(removed.ok(), await removed.text()).toBe(true)
          expect(await nextReadStatus(request, 'incidents')).toBe(404)
        })

        await test.step('APP-REALTIME-127: on PostgreSQL, every change an operator writes directly in the database takes effect on the reader’s very next read', async () => {
          await expectOperatorWritesSeenOnNextRead('postgres', {
            request,
            executeQuery,
            createAuthenticatedUser,
          })
        })
      } finally {
        await plannerDesk.close()
      }

      await test.step('APP-REALTIME-123: on PostgreSQL, a ban written directly in the database refuses her very next read though her session remains, and once the ban lapses her next read is admitted with nothing written', async () => {
        await expectDatabaseBanRefusedThenLapsed('postgres', rosa, {
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-REALTIME-129: on PostgreSQL, a repeat read with nothing changed about the reader costs one statement to know who she is', async () => {
        await expectRepeatReadCostsOneIdentityStatement('postgres', theo, {
          request,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-REALTIME-128: on SQLite, every change an operator writes directly in the database takes effect on the reader’s very next read', async () => {
        await startServerWithSchema(rotaApp, {
          mode: 'spawn',
          databaseEngine: 'sqlite',
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(seedRota('nadia@rota.example'))
        await expectOperatorWritesSeenOnNextRead('sqlite', {
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-REALTIME-123: on SQLite, a ban written directly in the database refuses her very next read though her session remains, and once the ban lapses her next read is admitted with nothing written', async () => {
        await expectDatabaseBanRefusedThenLapsed('sqlite', rosa, {
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-REALTIME-129: on SQLite, a repeat read with nothing changed about the reader costs one statement to know who she is', async () => {
        await expectRepeatReadCostsOneIdentityStatement('sqlite', theo, {
          request,
          createAuthenticatedUser,
        })
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 217 s — this test alone takes 96 s and APP-REALTIME-REGRESSION-3 121 s, each mostly waiting on the 30 s grant re-check; merged they would run past 3.5 minutes, and a retry re-runs the whole test
  test(
    'APP-REALTIME-REGRESSION-5: a live subscription ends with the session it opened with, and every group change closes it at once',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      signOut,
    }) => {
      test.setTimeout(360_000)
      const planner = { email: 'planner@shifts.example', password: 'Admin123!' }

      await test.step('Setup: the shift board members read', async () => {
        await startServerWithSchema(shiftBoardApp)
        await createAuthenticatedAdmin(planner)
      })

      await test.step('APP-REALTIME-070: a banned WebSocket subscriber is disconnected with the session-ended code', async () => {
        const { user: theo } = await createAuthenticatedUser({
          email: 'theo@shifts.example',
          password: 'Pass123!',
          name: 'Theo Relief',
        })
        await page.goto('/')
        await openWebSocketSink(page, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(planner)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lens depot, early shift', site: 'Lens' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Lens depot, early shift')
        const ban = await request.post('/api/auth/admin/ban-user', { data: { userId: theo.id } })
        expect(ban.status()).toBe(200)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(SESSION_ENDED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Béthune depot, night shift', site: 'Béthune' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Béthune depot, night shift')
      })

      await test.step('APP-REALTIME-083: signing out closes that session’s socket with the session-ended code, and only that one', async () => {
        const nadia = { email: 'nadia@shifts.example', password: 'Pass123!' }
        await createAuthenticatedUser({ ...nadia, name: 'Nadia Night' })
        await page.goto('/')
        const plannerDesk = await openSignedInContext(browser, page, planner)
        const phoneContext = await openSignedInContext(browser, page, nadia)
        try {
          const phone = await phoneContext.newPage()
          await phone.goto('/')
          await openWebSocketSink(page, 'shifts')
          await openWebSocketSink(phone, 'shifts')
          await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
          await expect.poll(() => webSocketFrames(phone)).toContain('"type":"subscribed"')
          await plannerDesk.request.post('/api/tables/shifts/records', {
            data: { fields: { title: 'Lille depot, early shift', site: 'Lille' } },
          })
          await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, early shift')
          await expect.poll(() => webSocketFrames(phone)).toContain('Lille depot, early shift')
          await signOut()
          await expect
            .poll(() => webSocketCloseCode(page), { timeout: 5000 })
            .toBe(SESSION_ENDED_CLOSE_CODE)
          await plannerDesk.request.post('/api/tables/shifts/records', {
            data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
          })
          await expect.poll(() => webSocketFrames(phone)).toContain('Roubaix depot, night shift')
          expect(await webSocketCloseCode(phone)).toBeUndefined()
          expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
        } finally {
          await phoneContext.close()
          await plannerDesk.close()
        }
      })

      await test.step('APP-REALTIME-084: signing out ends that session’s SSE stream at once', async () => {
        await createAuthenticatedUser({
          email: 'sami@shifts.example',
          password: 'Pass123!',
          name: 'Sami Swing',
        })
        await page.goto('/')
        const plannerDesk = await openSignedInContext(browser, page, planner)
        try {
          await openSseSink(page, 'shifts')
          await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')
          await plannerDesk.request.post('/api/tables/shifts/records', {
            data: { fields: { title: 'Arras depot, late shift', site: 'Arras' } },
          })
          await expect.poll(() => sseEvents(page)).toContain('Arras depot, late shift')
          await signOut()
          await expect.poll(() => sseEnded(page), { timeout: 5000 }).toBe(true)
          await plannerDesk.request.post('/api/tables/shifts/records', {
            data: { fields: { title: 'Douai depot, weekend shift', site: 'Douai' } },
          })
          expect(await sseEvents(page)).not.toContain('Douai depot, weekend shift')
          expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(401)
        } finally {
          await plannerDesk.close()
        }
      })

      await test.step('APP-REALTIME-085: an expired session’s socket is closed with the session-ended code at the next re-check', async () => {
        const { user: ines } = await createAuthenticatedUser({
          email: 'ines@shifts.example',
          password: 'Pass123!',
          name: 'Ines Early',
        })
        await page.goto('/')
        await openWebSocketSink(page, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(planner)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Calais depot, early shift', site: 'Calais' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Calais depot, early shift')
        await executeQuery(
          `UPDATE auth.session SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = '${ines.id}'`
        )
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
          .toBe(SESSION_ENDED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Dunkerque depot, night shift', site: 'Dunkerque' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Dunkerque depot, night shift')
      })

      await test.step('APP-REALTIME-086: a session deleted outside the engine closes its socket with the session-ended code at the next re-check', async () => {
        const { user: omar } = await createAuthenticatedUser({
          email: 'omar@shifts.example',
          password: 'Pass123!',
          name: 'Omar Overnight',
        })
        await page.goto('/')
        await openWebSocketSink(page, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(planner)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Valenciennes depot, late shift', site: 'Valenciennes' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Valenciennes depot, late shift')
        await executeQuery(`DELETE FROM auth.session WHERE user_id = '${omar.id}'`)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
          .toBe(SESSION_ENDED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Maubeuge depot, weekend shift', site: 'Maubeuge' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Maubeuge depot, weekend shift')
      })

      await test.step('APP-REALTIME-087: an SSE reconnect carrying an expired session is refused', async () => {
        const { user: paul } = await createAuthenticatedUser({
          email: 'paul@shifts.example',
          password: 'Pass123!',
          name: 'Paul Swing',
        })
        expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(200)
        await executeQuery(
          `UPDATE auth.session SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = '${paul.id}'`
        )
        expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(401)
      })

      await test.step('Setup: the crew board only the night crew reads, on the same database', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(crewBoardApp)
        await signIn(planner)
      })

      /** Put a new crew member on the night crew and leave her listening to the board, the page signed in as the planner. */
      const listenAsCrewMember = async (member: {
        readonly email: string
        readonly password: string
        readonly name: string
      }): Promise<void> => {
        const { user } = await createAuthenticatedUser(member)
        await signIn(planner)
        const joined = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: await groupId(request, 'night-crew'), userId: user.id },
        })
        expect(joined.ok()).toBe(true)
        await signIn(member)
        await page.goto('/')
        await openWebSocketSink(page, 'shifts')
        await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')
        await signIn(planner)
      }

      await test.step('APP-REALTIME-088: removal from the organisation closes the socket with the grant-changed code at once', async () => {
        await listenAsCrewMember({
          email: 'nora@shifts.example',
          password: 'Pass123!',
          name: 'Nora Night',
        })
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lille depot, night shift', site: 'Lille' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Lille depot, night shift')
        const removed = await request.post('/api/auth/organization/remove-member', {
          data: { memberIdOrEmail: 'nora@shifts.example' },
        })
        expect(removed.ok()).toBe(true)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Roubaix depot, night shift', site: 'Roubaix' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Roubaix depot, night shift')
      })

      await test.step('APP-REALTIME-090: renaming the group closes its members’ sockets at once, and the reconnect is judged under the new name', async () => {
        const lina = { email: 'lina@shifts.example', password: 'Pass123!', name: 'Lina Late' }
        await listenAsCrewMember(lina)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Arras depot, night shift', site: 'Arras' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Arras depot, night shift')
        const nightCrew = await groupId(request, 'night-crew')
        const renamed = await request.post('/api/auth/organization/update-team', {
          data: { teamId: nightCrew, data: { name: 'overnight-crew' } },
        })
        expect(renamed.ok()).toBe(true)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Douai depot, night shift', site: 'Douai' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Douai depot, night shift')
        await signIn(lina)
        expect((await request.get('/api/tables/shifts/subscribe/sse')).status()).toBe(404)
        await signIn(planner)
        // The group takes its declared name back for the next step.
        const restored = await request.post('/api/auth/organization/update-team', {
          data: { teamId: nightCrew, data: { name: 'night-crew' } },
        })
        expect(restored.ok()).toBe(true)
      })

      await test.step('APP-REALTIME-089: deleting the group closes its members’ sockets with the grant-changed code at once', async () => {
        await listenAsCrewMember({
          email: 'theo.crew@shifts.example',
          password: 'Pass123!',
          name: 'Theo Crew',
        })
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Lens depot, night shift', site: 'Lens' } },
        })
        await expect.poll(() => webSocketFrames(page)).toContain('Lens depot, night shift')
        const deleted = await request.post('/api/auth/organization/delete-team', {
          data: { teamId: await groupId(request, 'night-crew') },
        })
        expect(deleted.ok()).toBe(true)
        await expect
          .poll(() => webSocketCloseCode(page), { timeout: 5000 })
          .toBe(GRANT_CHANGED_CLOSE_CODE)
        await request.post('/api/tables/shifts/records', {
          data: { fields: { title: 'Béthune depot, night shift', site: 'Béthune' } },
        })
        expect(await webSocketFrames(page)).not.toContain('Béthune depot, night shift')
      })
    }
  )
})

/** A viewer of a scope table, granted one quote by the admin (`-106`). */
const quoteFeedApp = {
  name: 'atelier-nord-quote-feed-live',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
}

const lucasCredentials = { email: 'lucas@atelier-nord.example', password: 'LucasNord1234!' }
const camilleCredentials = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1234!',
}

/**
 * A subscription opened on the rows a grant admits its reader follows that
 * admission (`-106`).
 *
 * A viewer whose role reads no field of a scope table is admitted to the quote a
 * grant names; once that grant is removed his list answers `404`, and his open
 * socket closes.
 */
test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009: a live subscription follows the rows its subscriber is admitted to', () => {
  test(
    'APP-REALTIME-106: a WebSocket subscriber whose grant on the one row he may read is removed outside the engine is disconnected at the next grant re-check and receives no later change',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // The re-check runs every 30 s (`grantRecheckIntervalMs`); allow two ticks.
      test.setTimeout(120_000)

      // GIVEN: Lucas, a viewer whose role reads no field of a quote, granted
      // quote DV-2026-0142 alone by Camille, the admin
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer({ ...lucasCredentials, name: 'Lucas Roux' })
      await createAuthenticatedAdmin(camilleCredentials)
      const quote = await request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'DV-2026-0142', amount: 18_450 } },
      })
      expect(quote.status(), await quote.text()).toBe(201)
      const quoteId = String(((await quote.json()) as { readonly id: string | number }).id)
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [quoteId],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // AND: he listens to the quotes over a WebSocket
      await signIn(lucasCredentials)
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(200)
      await page.goto('/')
      await openWebSocketSink(page, 'quotes')
      await expect.poll(() => webSocketFrames(page)).toContain('"type":"subscribed"')

      // AND (control): an edit of his quote reaches him
      await signIn(camilleCredentials)
      await request.patch(`/api/tables/quotes/records/${quoteId}`, {
        data: { fields: { amount: 18_900 } },
      })
      await expect.poll(() => webSocketFrames(page)).toContain(quoteId)

      // WHEN: an operator removes his grant directly in the database — no engine door is involved
      await executeQuery(`DELETE FROM system.user_access WHERE user_id = '${lucas.user.id}'`)

      // AND (control): his list now answers as for a table that does not exist
      await signIn(lucasCredentials)
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
      await signIn(camilleCredentials)

      // THEN: within the re-check interval his socket is closed with the grant-changed code
      await expect
        .poll(() => webSocketCloseCode(page), { timeout: 70_000, intervals: [1000] })
        .toBe(GRANT_CHANGED_CLOSE_CODE)

      // AND: a later edit of the quote never reaches him
      const framesAtClose = await webSocketFrames(page)
      await request.patch(`/api/tables/quotes/records/${quoteId}`, {
        data: { fields: { amount: 19_250 } },
      })
      expect(await webSocketFrames(page)).toBe(framesAtClose)

      // AND: his reconnect is refused as for a table that does not exist
      await signIn(lucasCredentials)
      expect((await request.get('/api/tables/quotes/subscribe/sse')).status()).toBe(404)
    }
  )
})

// ─── A plain read follows the reader's current grant (DEC-1666) ──────────────

type Engine = 'postgres' | 'sqlite'

/** An auth table as each engine names it: SQLite has no schemas. */
const authTable = (engine: Engine, name: 'user' | 'session' | 'team' | 'team_member'): string =>
  engine === 'postgres' ? `auth.${name}` : `auth_${name}`

/** The assignments table as each engine names it. */
const userAccessTable = (engine: Engine): string =>
  engine === 'postgres' ? 'system.user_access' : 'system_user_access'

/** A moment `seconds` from now as each engine stores a timestamp (SQLite: epoch milliseconds). */
const secondsFromNow = (engine: Engine, seconds: number): string =>
  engine === 'postgres'
    ? `NOW() + INTERVAL '${seconds} seconds'`
    : String(Date.now() + seconds * 1000)

/** Wait until `deadline` (epoch milliseconds) is safely behind us. */
const waitPast = (deadline: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now()) + 750))

/**
 * A depot rota. Each table admits its reader through a different fact about
 * her, so each kind of grant change has a table whose next read shows it:
 * - `shifts`: her account role (members read it)
 * - `night_notes`: her group (the night crew reads it)
 * - `timesheets`: her email, which the row rule compares
 * - `incidents`: her assignment to a depot (a `user_access` row naming it)
 */
const rotaApp = {
  name: 'depot-rota',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'depot-lead' }],
    groups: [{ name: 'night-crew', description: 'Staff rostered on night shifts' }],
    scopeTables: ['depots'],
  },
  tables: [
    {
      id: 1,
      name: 'shifts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'site', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'night_notes',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'group:night-crew'], create: ['admin'] },
    },
    {
      id: 3,
      name: 'timesheets',
      fields: [
        { id: 1, name: 'worker_email', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'period', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'worker_email', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
    },
    {
      id: 4,
      name: 'depots',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 5,
      name: 'incidents',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'depot_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'depot-lead'], create: ['admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'depot_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.depots',
          },
        },
      },
    },
  ],
}

const rotaPlanner = { email: 'planner@rota.example', password: 'Admin123!' }

/** The rota's rows: one shift, one night note, two timesheets, two depots with one incident each. */
const seedRota = (nadiaEmail: string): string[] => [
  "INSERT INTO shifts (title, site) VALUES ('Lille depot, early shift', 'Lille')",
  "INSERT INTO night_notes (note) VALUES ('Gate 3 badge reader is down')",
  `INSERT INTO timesheets (worker_email, period) VALUES ('${nadiaEmail}', 'Week 47'), ('nadia.night@rota.example', 'Week 48')`,
  "INSERT INTO depots (id, name) VALUES ('lille', 'Lille'), ('roubaix', 'Roubaix')",
  "INSERT INTO incidents (summary, depot_id) VALUES ('Forklift battery swap overdue', 'lille'), ('Loading dock door jammed', 'roubaix')",
]

/** The values of `field` in the page of records `path` answers, which must be a 200. */
const readValues = async (
  request: APIRequestContext,
  table: string,
  field: string
): Promise<readonly unknown[]> => {
  const response = await request.get(`/api/tables/${table}/records`)
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  return body.records.map((record) => record.fields[field])
}

/** The status of her next read of `table`. */
const nextReadStatus = async (request: APIRequestContext, table: string): Promise<number> =>
  (await request.get(`/api/tables/${table}/records`)).status()

/** The SQL statements a response reports it ran (`X-Sovrium-Db-Queries`). */
const statementsOf = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing: the count is not reported, so nothing is measured'
  ).toBeDefined()
  return Number(raw)
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009: a plain read follows the reader’s current grant on her very next request', () => {
  test(
    'APP-REALTIME-120: a reader demoted through the engine is refused on her very next read, and admitted on the very next read once promoted back',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the depot rota, and Nadia, a member, reading its shifts
      await startServerWithSchema(rotaApp)
      await createAuthenticatedAdmin(rotaPlanner)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

        // WHEN: the planner demotes her to viewer, a role the shifts do not admit
        const demotion = await plannerDesk.request.post('/api/auth/admin/set-role', {
          data: { userId: nadia.id, role: 'viewer' },
        })
        expect(demotion.status()).toBe(200)

        // THEN: her very next read answers as for a table that does not exist
        expect(await nextReadStatus(request, 'shifts')).toBe(404)

        // WHEN: the planner makes her a member again
        const promotion = await plannerDesk.request.post('/api/auth/admin/set-role', {
          data: { userId: nadia.id, role: 'member' },
        })
        expect(promotion.status()).toBe(200)

        // THEN: her very next read lists the shifts again
        expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-121: a reader taken off a group through the engine is refused on her very next read of what the group reads',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the depot rota, and Nadia, a member outside the night crew
      await startServerWithSchema(rotaApp)
      await createAuthenticatedAdmin(rotaPlanner)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        expect(await nextReadStatus(request, 'night_notes')).toBe(404)
        const nightCrew = await groupId(plannerDesk.request, 'night-crew')

        // WHEN: the planner puts her on the night crew
        const joined = await plannerDesk.request.post('/api/auth/organization/add-team-member', {
          data: { teamId: nightCrew, userId: nadia.id },
        })
        expect(joined.ok()).toBe(true)

        // THEN: her very next read lists the crew's notes
        expect(await readValues(request, 'night_notes', 'note')).toEqual([
          'Gate 3 badge reader is down',
        ])

        // WHEN: the planner takes her off the crew
        const left = await plannerDesk.request.post('/api/auth/organization/remove-team-member', {
          data: { teamId: nightCrew, userId: nadia.id },
        })
        expect(left.ok()).toBe(true)

        // THEN: her very next read answers as for a table that does not exist
        expect(await nextReadStatus(request, 'night_notes')).toBe(404)
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-122: a reader banned through the engine has her very next read refused for want of a session',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the depot rota, and Nadia, a member, reading its shifts
      await startServerWithSchema(rotaApp)
      await createAuthenticatedAdmin(rotaPlanner)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

        // WHEN: the planner bans her account
        const ban = await plannerDesk.request.post('/api/auth/admin/ban-user', {
          data: { userId: nadia.id },
        })
        expect(ban.status()).toBe(200)

        // THEN: her very next read is refused for want of a session
        expect(await nextReadStatus(request, 'shifts')).toBe(401)
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-123: a ban written directly in the database refuses her very next read though her session remains, and once the ban lapses her next read is admitted with nothing written',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the depot rota on this engine
        await startServerWithSchema(
          rotaApp,
          engine === 'postgres'
            ? { freshDatabase: true }
            : { mode: 'spawn', databaseEngine: 'sqlite' }
        )
        await executeQuery(seedRota('nadia@rota.example'))

        // WHEN/THEN: a ban written in the database refuses her next read, and its lapse admits her again
        await expectDatabaseBanRefusedThenLapsed(engine, nadiaReader, {
          request,
          executeQuery,
          createAuthenticatedUser,
        })
      }
    }
  )

  test(
    'APP-REALTIME-124: a reader whose sessions are revoked through the engine is refused on her very next read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the depot rota, and Nadia, a member, reading its shifts
      await startServerWithSchema(rotaApp)
      await createAuthenticatedAdmin(rotaPlanner)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

        // WHEN: the planner revokes every session of her account
        const revoked = await plannerDesk.request.post('/api/auth/admin/revoke-user-sessions', {
          data: { userId: nadia.id },
        })
        expect(revoked.status()).toBe(200)

        // THEN: her very next read is refused for want of a session
        expect(await nextReadStatus(request, 'shifts')).toBe(401)
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-125: a session that reaches its expiry, with nothing written, refuses the very next read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the depot rota, and Nadia, a member, reading its shifts
      await startServerWithSchema(rotaApp)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))

      // AND: her session ends in a few seconds, and she reads before it does
      const expiry = Date.now() + 4000
      await executeQuery(
        `UPDATE auth.session SET expires_at = ${secondsFromNow('postgres', 4)} WHERE user_id = '${nadia.id}'`
      )
      expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

      // WHEN: the expiry passes, and nothing is written
      await waitPast(expiry)

      // THEN: her very next read is refused for want of a session
      expect(await nextReadStatus(request, 'shifts')).toBe(401)
    }
  )

  test(
    'APP-REALTIME-126: an assignment granted, moved to another record or removed through the engine takes effect on the reader’s very next read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the depot rota, and Nadia, a member who leads no depot yet
      await startServerWithSchema(rotaApp)
      await createAuthenticatedAdmin(rotaPlanner)
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia@rota.example',
        password: 'Pass123!',
        name: 'Nadia Night',
      })
      await executeQuery(seedRota('nadia@rota.example'))
      await page.goto('/')
      const plannerDesk = await openSignedInContext(browser, page, rotaPlanner)
      try {
        expect(await nextReadStatus(request, 'incidents')).toBe(404)

        // WHEN: the planner makes her lead of the Lille depot
        const granted = await plannerDesk.request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: nadia.id,
              table_slug: 'depots',
              record_ids: ['lille'],
              role: 'depot-lead',
            },
          },
        })
        expect(granted.status(), await granted.text()).toBe(201)
        const grantId = String(((await granted.json()) as { readonly id: string | number }).id)

        // THEN: her very next read lists Lille's incident, and only it
        expect(await readValues(request, 'incidents', 'summary')).toEqual([
          'Forklift battery swap overdue',
        ])

        // WHEN: the planner moves her assignment to the Roubaix depot
        const moved = await plannerDesk.request.patch(
          `/api/tables/user_access/records/${grantId}`,
          {
            data: { fields: { record_ids: ['roubaix'] } },
          }
        )
        expect(moved.status(), await moved.text()).toBe(200)

        // THEN: her very next read lists Roubaix's incident instead
        expect(await readValues(request, 'incidents', 'summary')).toEqual([
          'Loading dock door jammed',
        ])

        // WHEN: the planner removes the assignment
        const removed = await plannerDesk.request.delete(
          `/api/tables/user_access/records/${grantId}`
        )
        expect(removed.ok(), await removed.text()).toBe(true)

        // THEN: her very next read answers as for a table that does not exist
        expect(await nextReadStatus(request, 'incidents')).toBe(404)
      } finally {
        await plannerDesk.close()
      }
    }
  )

  test(
    'APP-REALTIME-127: on PostgreSQL, every change an operator writes directly in the database takes effect on the reader’s very next read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the depot rota on PostgreSQL
      await startServerWithSchema(rotaApp)
      await executeQuery(seedRota('nadia@rota.example'))

      // WHEN/THEN: each write below, made with no engine door involved, shows on her next read
      await expectOperatorWritesSeenOnNextRead('postgres', {
        request,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-REALTIME-128: on SQLite, every change an operator writes directly in the database takes effect on the reader’s very next read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the depot rota on SQLite
      await startServerWithSchema(rotaApp, { mode: 'spawn', databaseEngine: 'sqlite' })
      await executeQuery(seedRota('nadia@rota.example'))

      // WHEN/THEN: each write below, made with no engine door involved, shows on her next read
      await expectOperatorWritesSeenOnNextRead('sqlite', {
        request,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-REALTIME-129: a repeat read with nothing changed about the reader costs one statement to know who she is, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      for (const engine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the depot rota on this engine, reporting the statements each request runs
        await startServerWithSchema(rotaApp, {
          mode: 'spawn',
          databaseEngine: engine,
          freshDatabase: true,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await executeQuery(seedRota('nadia@rota.example'))

        // WHEN/THEN: her repeat reads cost one statement to know who she is
        await expectRepeatReadCostsOneIdentityStatement(engine, nadiaReader, {
          request,
          createAuthenticatedUser,
        })
      }
    }
  )
})

/**
 * APP-REALTIME-127 / -128. Nadia, a member on the night crew, leading the Lille
 * depot and owner of one timesheet, reads the rota; an operator then changes
 * each fact the rota judges her by, directly in the database, and each change
 * shows on her next read: her group membership and its name, her assignment,
 * her email, her role, and finally her session.
 */
const expectOperatorWritesSeenOnNextRead = async (
  engine: Engine,
  fixtures: {
    readonly request: APIRequestContext
    readonly executeQuery: (
      sql: string | string[]
    ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>
    readonly createAuthenticatedUser: (data: {
      readonly email: string
      readonly password: string
      readonly name: string
    }) => Promise<{ readonly user: { readonly id: string } }>
  }
): Promise<void> => {
  const { request, executeQuery } = fixtures
  const { user: nadia } = await fixtures.createAuthenticatedUser({
    email: 'nadia@rota.example',
    password: 'Pass123!',
    name: 'Nadia Night',
  })
  const team = authTable(engine, 'team')
  const teamMember = authTable(engine, 'team_member')
  await executeQuery([
    `INSERT INTO ${teamMember} (id, team_id, user_id) SELECT 'night-crew-nadia', id, '${nadia.id}' FROM ${team} WHERE name = 'night-crew'`,
    userAccessInsert(engine, {
      userId: nadia.id,
      tableSlug: 'depots',
      recordIds: ['lille'],
      role: 'depot-lead',
    }),
  ])

  // Control: every fact admits her, so each refusal below is the write's doing
  expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
  expect(await readValues(request, 'night_notes', 'note')).toEqual(['Gate 3 badge reader is down'])
  expect(await readValues(request, 'timesheets', 'period')).toEqual(['Week 47'])
  expect(await readValues(request, 'incidents', 'summary')).toEqual([
    'Forklift battery swap overdue',
  ])

  // The group renamed, then named back: refused, then admitted again
  await executeQuery(`UPDATE ${team} SET name = 'overnight-crew' WHERE name = 'night-crew'`)
  expect(await nextReadStatus(request, 'night_notes'), `group renamed on ${engine}`).toBe(404)
  await executeQuery(`UPDATE ${team} SET name = 'night-crew' WHERE name = 'overnight-crew'`)
  expect(await readValues(request, 'night_notes', 'note')).toEqual(['Gate 3 badge reader is down'])

  // Her membership deleted
  await executeQuery(`DELETE FROM ${teamMember} WHERE user_id = '${nadia.id}'`)
  expect(await nextReadStatus(request, 'night_notes'), `membership deleted on ${engine}`).toBe(404)

  // Her assignment moved to another depot, then re-roled to a role the incidents do not admit
  const userAccess = userAccessTable(engine)
  const roubaix = engine === 'postgres' ? "ARRAY['roubaix']" : `'["roubaix"]'`
  await executeQuery(
    `UPDATE ${userAccess} SET record_ids = ${roubaix} WHERE user_id = '${nadia.id}'`
  )
  expect(await readValues(request, 'incidents', 'summary')).toEqual(['Loading dock door jammed'])
  await executeQuery(`UPDATE ${userAccess} SET role = 'viewer' WHERE user_id = '${nadia.id}'`)
  expect(await nextReadStatus(request, 'incidents'), `assignment re-roled on ${engine}`).toBe(404)

  // Her email changed: the timesheet the rule matches is now the other one
  const user = authTable(engine, 'user')
  await executeQuery(
    `UPDATE ${user} SET email = 'nadia.night@rota.example' WHERE id = '${nadia.id}'`
  )
  expect(await readValues(request, 'timesheets', 'period')).toEqual(['Week 48'])

  // Her role demoted
  await executeQuery(`UPDATE ${user} SET role = 'viewer' WHERE id = '${nadia.id}'`)
  expect(await nextReadStatus(request, 'shifts'), `role demoted on ${engine}`).toBe(404)

  // Her sessions deleted
  await executeQuery(`DELETE FROM ${authTable(engine, 'session')} WHERE user_id = '${nadia.id}'`)
  expect(await nextReadStatus(request, 'shifts'), `sessions deleted on ${engine}`).toBe(401)
}

/** The fixtures the per-engine plain-read checks read with, the rota already booted and seeded. */
interface RotaFixtures {
  readonly request: APIRequestContext
  readonly executeQuery: (
    sql: string | string[]
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>
  readonly createAuthenticatedUser: (data: {
    readonly email: string
    readonly password: string
    readonly name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
}

/** A reader of the rota, signed up by the check that reads as her. */
interface RotaReader {
  readonly email: string
  readonly password: string
  readonly name: string
}

/** Nadia, the reader of a check that boots the rota for itself. */
const nadiaReader: RotaReader = {
  email: 'nadia@rota.example',
  password: 'Pass123!',
  name: 'Nadia Night',
}

/** Rosa and Théo, the readers of the checks that share a boot with other readers in the regression. */
const rosa: RotaReader = { email: 'rosa@rota.example', password: 'Pass123!', name: 'Rosa Relief' }
const theo: RotaReader = { email: 'theo@rota.example', password: 'Pass123!', name: 'Théo Early' }

/**
 * APP-REALTIME-123, on the rota already booted on `engine`: a ban an operator
 * writes directly in the database refuses the reader's very next read though
 * her session remains, and once it lapses her next read is admitted with
 * nothing written.
 */
const expectDatabaseBanRefusedThenLapsed = async (
  engine: Engine,
  reader: RotaReader,
  { request, executeQuery, createAuthenticatedUser }: RotaFixtures
): Promise<void> => {
  // GIVEN: the reader, a member, reading the shifts
  const { user } = await createAuthenticatedUser(reader)
  expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

  // WHEN: an operator bans her for a few seconds directly in the database, leaving her session row in place
  const lapse = Date.now() + 4000
  await executeQuery(
    `UPDATE ${authTable(engine, 'user')} SET banned = ${engine === 'postgres' ? 'true' : '1'}, ban_expires = ${secondsFromNow(engine, 4)} WHERE id = '${user.id}'`
  )
  const sessions = await executeQuery(
    `SELECT COUNT(*) AS n FROM ${authTable(engine, 'session')} WHERE user_id = '${user.id}'`
  )

  // THEN: her very next read is refused as a session that no longer stands, though the session row remains
  expect(await nextReadStatus(request, 'shifts'), `on ${engine}`).toBe(401)
  expect(Number(sessions.rows[0]?.n)).toBeGreaterThan(0)

  // WHEN: the ban's end date passes, and nothing is written
  await waitPast(lapse)

  // THEN: her next read, on the same session, is admitted again
  expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])
}

/**
 * APP-REALTIME-129, on the rota already booted on `engine` with
 * `SOVRIUM_DB_QUERY_HEADER=on`: a repeat read with nothing changed about the
 * reader costs one statement to know who she is.
 */
const expectRepeatReadCostsOneIdentityStatement = async (
  engine: Engine,
  reader: RotaReader,
  { request, createAuthenticatedUser }: Omit<RotaFixtures, 'executeQuery'>
): Promise<void> => {
  // GIVEN: the reader has already read the shifts once since signing in
  await createAuthenticatedUser(reader)
  const first = await request.get('/api/tables/shifts/records')
  expect(first.status()).toBe(200)

  // WHEN: she reads one shift, then the page of shifts, again
  const one = await request.get('/api/tables/shifts/records/1')
  const list = await request.get('/api/tables/shifts/records')

  // THEN: both answer as before
  expect(one.status(), await one.text()).toBe(200)
  expect(await readValues(request, 'shifts', 'title')).toEqual(['Lille depot, early shift'])

  // AND: knowing who she is cost one statement: the record read is one more, the page two more (rows and total)
  expect(statementsOf(one), `one shift on ${engine}`).toBeLessThanOrEqual(2)
  expect(statementsOf(list), `a page of shifts on ${engine}`).toBeLessThanOrEqual(3)
}
