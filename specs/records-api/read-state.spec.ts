/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for read state on a relationship
 *
 * User Story: US-RECORDS-API-READ-STATE
 * Source: src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts (`readState`)
 *
 * `readState: true` on the link field of a child table (a message's `channel`)
 * keeps, per reader and per parent, how far she has read. The parent's rows then
 * carry a read-only `unreadCount` — the children created after her last-read
 * position that she may read, her own excepted — and a message scroller showing
 * the children marks the parent read as they are drawn, placing a "New" marker
 * above the first unread one.
 *
 * Comment read state (`comments.readTracking`) is a different store with its own home in
 * `specs/records-api/record-history/`.
 *
 * `readTracking: true` on a table gives each record its OWN read state per
 * signed-in reader, an inbox of applications: a row carries a read-only
 * `unread` for her until she marks it read (`POST …/read`), and again once she
 * marks it unread (`DELETE …/read`). It shares the reader's one read position
 * per record with the relationship counts above, so a table declaring both
 * moves both with one mark.
 *
 * The conversation page binds a `message-scroller` to the channel's messages.
 */

const PASSWORD = 'StudioChat2026!'
const INES = { email: 'ines.ferrand@studio.example', password: PASSWORD, name: 'Inès Ferrand' }
const THEO = { email: 'theo.lemaire@studio.example', password: PASSWORD, name: 'Théo Lemaire' }
const LEA = { email: 'lea.garnier@studio.example', password: PASSWORD, name: 'Léa Garnier' }

const channelsTable = {
  id: 1,
  name: 'channels',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
  permissions: { read: ['admin', 'member'] as const, create: ['admin'] as const },
}

/** Messages of a channel; a message addressed to the leads is hidden from everyone else. */
const messagesTable = {
  id: 2,
  name: 'messages',
  fields: [
    { id: 1, name: 'body', type: 'long-text' as const, required: true },
    {
      id: 2,
      name: 'channel',
      type: 'relationship' as const,
      relatedTable: 'channels',
      relationType: 'many-to-one',
      readState: true,
    },
    { id: 3, name: 'audience', type: 'single-line-text' as const, required: true },
  ],
  permissions: {
    read: ['admin', 'member'] as const,
    create: ['admin', 'member'] as const,
  },
  rowLevelPermissions: {
    read: { when: { field: 'audience', operator: 'neq' as const, value: 'leads' } },
  },
}

const studioChat = {
  name: 'studio-chat',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [channelsTable, messagesTable],
}

/** The same app with a channel page whose scroller draws the channel's messages. */
const studioChatWithConversation = {
  ...studioChat,
  pages: [
    {
      name: 'channel',
      path: '/channels/:id',
      dataSource: { table: 'channels', mode: 'single', param: 'id' },
      meta: { lang: 'en-US', title: 'Channel', description: 'A channel of the studio' },
      components: [
        { type: 'text', content: '$record.name' },
        {
          type: 'message-scroller',
          height: '480px',
          dataSource: {
            table: 'messages',
            filter: [{ field: 'channel', operator: 'eq', value: '$param.id' }],
            sort: [{ field: 'created_at', direction: 'asc' }],
          },
          children: [
            {
              type: 'message',
              author: '$record.created_by',
              children: [{ type: 'bubble', content: '$record.body' }],
            },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded

/** Post a message to a channel as whoever is signed in; answers its id. */
const postMessage = async (
  request: APIRequestContext,
  channel: number,
  body: string,
  audience: 'everyone' | 'leads' = 'everyone'
): Promise<string> => {
  const posted = await request.post('/api/tables/messages/records', {
    data: { fields: { body, channel, audience } },
  })
  expect(posted.status(), await posted.text()).toBe(201)
  return String(((await posted.json()) as { readonly id: string | number }).id)
}

/** The caller's unread count on one channel, as its row in the records API carries it. */
const unreadCountOf = async (request: APIRequestContext, channel: number): Promise<unknown> => {
  const read = await request.get(`/api/tables/channels/records/${channel}`)
  expect(read.status(), await read.text()).toBe(200)
  return ((await read.json()) as { readonly fields: Record<string, unknown> }).fields['unreadCount']
}

/** Create the three colleagues, Inès the admin, and the #atelier channel. */
const seedStudio = async (fixtures: {
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: typeof INES) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof THEO) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}) => {
  await fixtures.createAuthenticatedMember(THEO)
  await fixtures.createAuthenticatedMember(LEA)
  await fixtures.createAuthenticatedAdmin(INES)
  const channel = await fixtures.request.post('/api/tables/channels/records', {
    data: { fields: { name: 'atelier' } },
  })
  expect(channel.status(), await channel.text()).toBe(201)
}

/**
 * The live channel page: the scroller redraws on every new message of the
 * channel (it follows its table for a signed-in reader), and a composer at its
 * foot posts into it.
 * A redraw is the server's answer for the frame, read with the reader's moved
 * read position.
 */
const studioChatLive = {
  ...studioChat,
  forms: [
    {
      id: 1,
      name: 'new-message',
      title: 'New message',
      submitTo: { table: 'messages' },
      fields: [
        { kind: 'table-field', column: 'body', label: 'Message' },
        { kind: 'table-field', column: 'channel', hidden: true },
        { kind: 'table-field', column: 'audience', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'channel',
      path: '/channels/:id',
      dataSource: { table: 'channels', mode: 'single', param: 'id' },
      meta: { lang: 'en-US', title: 'Channel', description: 'A channel of the studio' },
      components: [
        { type: 'text', content: '$record.name' },
        {
          type: 'message-scroller',
          height: '480px',
          props: { id: 'channel-feed' },
          dataSource: {
            table: 'messages',
            filter: [{ field: 'channel', operator: 'eq', value: '$param.id' }],
            sort: [{ field: 'created_at', direction: 'asc' }],
          },
          children: [
            {
              type: 'message',
              author: '$record.created_by',
              children: [{ type: 'bubble', content: '$record.body' }],
            },
          ],
        },
        {
          type: 'form',
          formRef: 'new-message',
          presentation: 'composer',
          appendTo: 'channel-feed',
          inlinePrefill: {
            prefill: { channel: '$parent.id', audience: 'everyone' },
            lockPrefill: true,
          },
        },
      ],
    },
  ],
} as unknown as AppEncoded

const READ_MESSAGE = 'The Lefort kitchen survey is on Thursday.'
const FIRST_UNREAD = 'Bring the laser measure, the old one drifts.'

/**
 * Théo read #atelier after Inès's first message and two were posted since;
 * he opens the live channel, sees the New marker, and waits until drawing the
 * messages marked the channel read — so any later redraw reads his MOVED
 * position. Answers his page's conversation log.
 */
const openLiveChannelWithUnread = async (fixtures: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly startServerWithSchema: (app: AppEncoded) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof INES) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof THEO) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}) => {
  const { page, request, signIn } = fixtures
  await fixtures.startServerWithSchema(studioChatLive)
  await seedStudio(fixtures)
  await postMessage(request, 1, READ_MESSAGE)
  await signIn(THEO)
  expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
  await signIn(INES)
  await postMessage(request, 1, FIRST_UNREAD)
  await postMessage(request, 1, 'Client asked for oak, not walnut.')
  await signIn(THEO)
  await page.goto('/channels/1')
  const log = page.getByRole('log')
  await expect(log.getByText('Client asked for oak, not walnut.')).toBeVisible()
  await expectNewMarkerAboveFirstUnread(log)
  await expect.poll(() => unreadCountOf(request, 1), { timeout: 15_000 }).toBe(0)
  return log
}

/** The New marker sits between the message Théo had read and the first he had not. */
const expectNewMarkerAboveFirstUnread = async (log: Locator) => {
  await expect(log.getByText('New', { exact: true })).toBeVisible()
  const drawn = await log.innerText()
  const read = drawn.indexOf(READ_MESSAGE)
  const marker = drawn.indexOf('New')
  const firstUnread = drawn.indexOf(FIRST_UNREAD)
  expect(read).toBeGreaterThanOrEqual(0)
  expect(marker).toBeGreaterThan(read)
  expect(firstUnread).toBeGreaterThan(marker)
}

/** The digest of what the conversation frame last drew: it changes only when the server redraws it. */
const frameDigestOf = (page: Page): Promise<string | null> =>
  page.locator('[data-conversation-digest]').first().getAttribute('data-conversation-digest')

/** Inès's own browser on the same server, signed in. */
const openInesContext = async (browser: Browser, page: Page): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: INES.email, password: INES.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

// ── Read state of the record itself (`readTracking`) ──────────────────────────

const MAX = { email: 'max.perrin@studio.example', password: PASSWORD, name: 'Max Perrin' }

/**
 * Job applications a hiring form files. A member reads every application but
 * the board's (the head-of-finance search), and only an admin reads the salary
 * an applicant expects. Without `readTracking`: the table every other config
 * here builds on.
 */
const untrackedApplicationsTable = {
  id: 3,
  name: 'applications',
  fields: [
    { id: 1, name: 'applicant', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'position', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'expected_salary', type: 'integer' as const },
    { id: 4, name: 'stage', type: 'single-line-text' as const },
    { id: 5, name: 'confidentiality', type: 'single-line-text' as const, required: true },
  ],
  permissions: {
    read: ['admin', 'member'] as const,
    create: ['admin', 'member'] as const,
    update: ['admin', 'member'] as const,
    fields: [{ field: 'expected_salary', read: ['admin'] as const }],
  },
  rowLevelPermissions: {
    read: { when: { field: 'confidentiality', operator: 'neq' as const, value: 'board' } },
  },
}

/** The same applications, each one read or unread per recruiter. */
const applicationsTable = { ...untrackedApplicationsTable, readTracking: true }

const hiringDesk = {
  name: 'hiring-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [applicationsTable],
}

/** The three applications the form filed, by applicant. */
interface Applications {
  readonly camille: string
  readonly hugo: string
  readonly nadia: string
}

/** File one application as whoever is signed in; answers its id. */
const fileApplication = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, string | number>>
): Promise<string> => {
  const filed = await request.post('/api/tables/applications/records', { data: { fields } })
  expect(filed.status(), await filed.text()).toBe(201)
  return String(((await filed.json()) as { readonly id: string | number }).id)
}

/** File the three applications of the week, as whoever is signed in. */
const fileApplications = async (request: APIRequestContext): Promise<Applications> => ({
  camille: await fileApplication(request, {
    applicant: 'Camille Roux',
    position: 'Cabinet maker',
    expected_salary: 38_000,
    confidentiality: 'team',
  }),
  hugo: await fileApplication(request, {
    applicant: 'Hugo Martin',
    position: 'Upholsterer',
    expected_salary: 34_000,
    confidentiality: 'team',
  }),
  nadia: await fileApplication(request, {
    applicant: 'Nadia Benali',
    position: 'Head of finance',
    expected_salary: 72_000,
    confidentiality: 'board',
  }),
})

/** Théo and Léa recruit, Inès runs the studio; Inès files the week's applications. */
const seedHiringDesk = async (fixtures: {
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: typeof INES) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof THEO) => Promise<unknown>
}): Promise<Applications> => {
  await fixtures.createAuthenticatedMember(THEO)
  await fixtures.createAuthenticatedMember(LEA)
  await fixtures.createAuthenticatedAdmin(INES)
  return fileApplications(fixtures.request)
}

/**
 * Switch the browser between people who each sign in ONCE: the first time a
 * person acts she signs in, and her session cookies are put back every time
 * after. Changing who acts then costs no sign-in, so a long run of steps on one
 * server stays under the limit on sign-ins however fast it goes. The sessions
 * live on one server: make a new switch after a boot.
 */
const switchBetweenPeople = (
  context: BrowserContext,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
) => {
  const sessions = new Map<string, Awaited<ReturnType<BrowserContext['cookies']>>>()
  return async (person: typeof THEO): Promise<void> => {
    const session = sessions.get(person.email)
    if (session === undefined) {
      await signIn(person)
      sessions.set(person.email, await context.cookies())
      return
    }
    await context.clearCookies()
    await context.addCookies(session)
  }
}

/** One application as the caller's records API answers it. */
const applicationOf = async (
  request: APIRequestContext,
  id: string
): Promise<Readonly<Record<string, unknown>>> => {
  const read = await request.get(`/api/tables/applications/records/${id}`)
  expect(read.status(), await read.text()).toBe(200)
  return ((await read.json()) as { readonly fields: Record<string, unknown> }).fields
}

/** The caller's list of applications, each row's fields by applicant. */
const applicationsListed = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, Readonly<Record<string, unknown>>>>> => {
  const listed = await request.get('/api/tables/applications/records')
  expect(listed.status(), await listed.text()).toBe(200)
  const { records } = (await listed.json()) as {
    readonly records: readonly { readonly fields: Record<string, unknown> }[]
  }
  return Object.fromEntries(
    records.map((record) => [String(record.fields['applicant']), record.fields])
  )
}

/** Each application the caller lists, by applicant: whether it is unread to her. */
const unreadByApplicant = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> =>
  Object.fromEntries(
    Object.entries(await applicationsListed(request)).map(([applicant, fields]) => [
      applicant,
      fields['unread'],
    ])
  )

/** The read positions the caller's account export lists, as table and record. */
const readPositionsExported = async (
  request: APIRequestContext
): Promise<readonly { readonly table: string; readonly recordId: string }[]> => {
  const exported = await request.get('/api/account/export')
  expect(exported.status(), await exported.text()).toBe(200)
  const { readState } = (await exported.json()) as {
    readonly readState: readonly { readonly table: string; readonly recordId: string }[]
  }
  return readState.map(({ table, recordId }) => ({ table, recordId }))
}

/** Mark an application read (`POST`) or unread (`DELETE`) as the caller. */
const markApplication = (request: APIRequestContext, id: string, as: 'read' | 'unread') =>
  as === 'read'
    ? request.post(`/api/tables/applications/records/${id}/read`)
    : request.delete(`/api/tables/applications/records/${id}/read`)

test.describe('US-RECORDS-API-READ-STATE: Read state on a relationship', () => {
  test(
    'API-RECORDS-READ-STATE-001: opening a channel shows a New marker above the messages posted since the reader last read it, and her unread count drops to zero',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo read #atelier after Inès's first message, and two more were posted since
      await startServerWithSchema(studioChatWithConversation)
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')
      await signIn(THEO)
      expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
      expect(await unreadCountOf(request, 1)).toBe(0)
      await signIn(INES)
      await postMessage(request, 1, 'Bring the laser measure, the old one drifts.')
      await postMessage(request, 1, 'Client asked for oak, not walnut.')
      await signIn(THEO)
      expect(await unreadCountOf(request, 1)).toBe(2)

      // WHEN: Théo opens the channel
      await page.goto('/channels/1')
      const log = page.getByRole('log')
      await expect(log.getByText('Client asked for oak, not walnut.')).toBeVisible()

      // THEN: the New marker sits between the message he had read and the first he had not
      const drawn = await log.innerText()
      const read = drawn.indexOf('The Lefort kitchen survey is on Thursday.')
      const marker = drawn.indexOf('New')
      const firstUnread = drawn.indexOf('Bring the laser measure, the old one drifts.')
      expect(read).toBeGreaterThanOrEqual(0)
      expect(marker).toBeGreaterThan(read)
      expect(firstUnread).toBeGreaterThan(marker)

      // AND: drawing the messages marked the channel read — his count drops to zero
      await expect.poll(() => unreadCountOf(request, 1), { timeout: 10_000 }).toBe(0)
    }
  )

  test(
    'API-RECORDS-READ-STATE-002: two members who last read a channel at different points each read their own unread count',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo read #atelier after two messages; Léa has never opened it
      await startServerWithSchema(studioChat)
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await postMessage(request, 1, 'Delivery of the oak boards moved to Monday.')
      await postMessage(request, 1, 'Invoice DV-2026-0142 is paid.')
      await signIn(THEO)
      expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)

      // WHEN: a third message is posted
      await signIn(INES)
      await postMessage(request, 1, 'Site visit at 14 rue des Tanneurs Rêveurs confirmed.')

      // THEN: Théo counts the one he has not read, Léa all three
      await signIn(THEO)
      expect(await unreadCountOf(request, 1)).toBe(1)
      await signIn(LEA)
      expect(await unreadCountOf(request, 1)).toBe(3)
    }
  )

  test(
    'API-RECORDS-READ-STATE-003: a message the reader may not read is never counted as unread',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two messages for everyone and one addressed to the leads, which a member may not read
      await startServerWithSchema(studioChat)
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await postMessage(request, 1, 'Workshop closed on Friday afternoon.')
      await postMessage(request, 1, 'Margin on the Lefort job is 18 %.', 'leads')
      await postMessage(request, 1, 'New sanding belts are in the store room.')

      // WHEN: Théo, a member, reads the channel's unread count
      await signIn(THEO)
      const count = await unreadCountOf(request, 1)

      // THEN: it counts the two he may read, as his list of the channel's messages returns them
      const listed = (await (await request.get('/api/tables/messages/records')).json()) as {
        readonly records: readonly { readonly fields: Record<string, unknown> }[]
      }
      expect(listed.records.map((record) => record.fields['body'])).not.toContain(
        'Margin on the Lefort job is 18 %.'
      )
      expect(listed.records).toHaveLength(2)
      expect(count).toBe(2)
    }
  )

  test(
    'API-RECORDS-READ-STATE-004: a reader’s own messages never count as unread to her',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo posts twice in #atelier and Inès once
      await startServerWithSchema(studioChat)
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await signIn(THEO)
      await postMessage(request, 1, 'I take the Thursday survey.')
      await postMessage(request, 1, 'And the Friday delivery.')
      await signIn(INES)
      await postMessage(request, 1, 'Thanks Théo.')

      // WHEN: Théo reads his unread count
      await signIn(THEO)

      // THEN: only Inès's message counts
      expect(await unreadCountOf(request, 1)).toBe(1)
    }
  )

  test(
    'API-RECORDS-READ-STATE-005: marking a channel read answers its counts after the move, and a channel the reader may not read answers 404 like one that does not exist',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: #atelier with one unread message for Léa, and #direction, which only admins may read
      await startServerWithSchema({
        ...studioChat,
        tables: [
          {
            ...channelsTable,
            rowLevelPermissions: {
              read: { when: { field: 'name', operator: 'neq' as const, value: 'direction' } },
            },
          },
          messagesTable,
        ],
      })
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      const direction = await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'direction' } },
      })
      expect(direction.status()).toBe(201)
      await postMessage(request, 1, 'Quotes for the Lefort job go out tonight.')

      // WHEN: Léa marks #atelier read
      await signIn(LEA)
      const marked = await request.post('/api/tables/channels/records/1/read')

      // THEN: the answer carries her count after the move, and her row agrees
      expect(marked.status(), await marked.text()).toBe(200)
      expect(await marked.json()).toEqual({ recordId: '1', counts: { unreadCount: 0 } })
      expect(await unreadCountOf(request, 1)).toBe(0)

      // AND: a channel she may not read answers exactly as one that does not exist
      const hidden = await request.post('/api/tables/channels/records/2/read')
      const missing = await request.post('/api/tables/channels/records/999/read')
      expect(hidden.status()).toBe(404)
      expect(missing.status()).toBe(404)
      expect(await hidden.text()).toBe(await missing.text())
    }
  )

  test(
    'API-RECORDS-READ-STATE-006: a parent read without a reader carries no unread count',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: channels anyone may read, with one message posted in #atelier
      await startServerWithSchema({
        ...studioChat,
        tables: [
          { ...channelsTable, permissions: { read: 'all' as const, create: ['admin'] as const } },
          messagesTable,
        ],
      })
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await postMessage(request, 1, 'Open day on Saturday, everyone welcome.')
      // Control: a signed-in member does carry the count
      await signIn(LEA)
      expect(await unreadCountOf(request, 1)).toBe(1)

      // WHEN: an anonymous visitor reads the channel
      await signOut()
      const read = await request.get('/api/tables/channels/records/1')

      // THEN: the row is served, without any unread count
      expect(read.status()).toBe(200)
      const fields = ((await read.json()) as { readonly fields: Record<string, unknown> }).fields
      expect(fields['name']).toBe('atelier')
      expect(fields).not.toHaveProperty('unreadCount')
    }
  )

  test(
    'API-RECORDS-READ-STATE-007: a message another member posts while the reader is on the channel redraws it with the New marker still above the same message',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo opened #atelier on two unread messages, and his read position has moved
      const log = await openLiveChannelWithUnread({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const opened = await frameDigestOf(page)

      // WHEN: Inès posts a message from her own browser
      const ines = await openInesContext(browser, page)
      await postMessage(ines.request, 1, 'The van is booked for 8 am.')

      // THEN: the conversation is redrawn with her message...
      await expect(log.getByText('The van is booked for 8 am.')).toBeVisible()
      await expect.poll(() => frameDigestOf(page)).not.toBe(opened)

      // AND: the New marker is still above the first message Théo had not read
      await expectNewMarkerAboveFirstUnread(log)
      await ines.close()
    }
  )

  test(
    'API-RECORDS-READ-STATE-008: the reader sending a message redraws the channel with the New marker still in place, and a reload draws it from her new read position',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo opened #atelier on two unread messages, and his read position has moved
      const log = await openLiveChannelWithUnread({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const opened = await frameDigestOf(page)

      // WHEN: Théo sends a message from the composer
      const composer = page.getByRole('textbox', { name: 'Message' })
      await composer.fill('I will bring the oak samples.')
      await composer.press('Enter')

      // THEN: the conversation is redrawn with his message, the New marker still in place
      await expect(log.getByText('I will bring the oak samples.')).toBeVisible()
      await expect.poll(() => frameDigestOf(page)).not.toBe(opened)
      await expectNewMarkerAboveFirstUnread(log)

      // WHEN: he reloads the channel, having read everything
      await page.reload()
      await expect(log.getByText('I will bring the oak samples.')).toBeVisible()

      // THEN: the marker is drawn from his new read position: there is none
      await expect(log.getByText('New', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'API-RECORDS-READ-STATE-009: on a table that tracks reading, every record is unread to a signed-in reader until she marks it read, in her list and in each record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Inès filed the week's three applications on the hiring desk
      await startServerWithSchema(hiringDesk)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Théo lists the applications and opens Camille's
      await signIn(THEO)
      const listed = await unreadByApplicant(request)
      const camille = await applicationOf(request, filed.camille)

      // THEN: each application he may read is unread to him, in the list and in the record
      expect(listed).toEqual({ 'Camille Roux': true, 'Hugo Martin': true })
      expect(camille['applicant']).toBe('Camille Roux')
      expect(camille['unread']).toBe(true)

      // AND: the applications Inès filed herself start unread to her too
      await signIn(INES)
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': true,
        'Hugo Martin': true,
        'Nadia Benali': true,
      })
    }
  )

  test(
    'API-RECORDS-READ-STATE-010: marking a record read answers it read, her rows then read it as read, and a colleague updating it later leaves it read',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the week's applications, all unread to Théo
      await startServerWithSchema(hiringDesk)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await signIn(THEO)

      // WHEN: Théo marks Camille's application read
      const marked = await markApplication(request, filed.camille, 'read')

      // THEN: the answer says it is read to him, and no other count applies
      expect(marked.status(), await marked.text()).toBe(200)
      expect(await marked.json()).toEqual({ recordId: filed.camille, counts: {}, unread: false })

      // AND: his list and the record read it as read, and Hugo's is still unread
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': false,
        'Hugo Martin': true,
      })
      expect((await applicationOf(request, filed.camille))['unread']).toBe(false)

      // AND: marking it read again answers the same
      const again = await markApplication(request, filed.camille, 'read')
      expect(again.status()).toBe(200)
      expect(await again.json()).toEqual({ recordId: filed.camille, counts: {}, unread: false })

      // WHEN: Inès moves Camille to the interview stage
      await signIn(INES)
      const moved = await request.patch(`/api/tables/applications/records/${filed.camille}`, {
        data: { fields: { stage: 'Interview' } },
      })
      expect(moved.status(), await moved.text()).toBe(200)

      // THEN: the application stays read to Théo
      await signIn(THEO)
      const camille = await applicationOf(request, filed.camille)
      expect(camille['stage']).toBe('Interview')
      expect(camille['unread']).toBe(false)
    }
  )

  test(
    'API-RECORDS-READ-STATE-011: marking a read record unread answers it unread, her rows read it as unread again, and it can be marked read once more',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo read Camille's application
      await startServerWithSchema(hiringDesk)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await signIn(THEO)
      expect((await markApplication(request, filed.camille, 'read')).status()).toBe(200)
      expect((await applicationOf(request, filed.camille))['unread']).toBe(false)

      // WHEN: he marks it unread, to come back to it after lunch
      const unmarked = await markApplication(request, filed.camille, 'unread')

      // THEN: the answer says it is unread to him
      expect(unmarked.status(), await unmarked.text()).toBe(200)
      expect(await unmarked.json()).toEqual({ recordId: filed.camille, counts: {}, unread: true })

      // AND: his list and the record read it as unread again
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': true,
        'Hugo Martin': true,
      })
      expect((await applicationOf(request, filed.camille))['unread']).toBe(true)

      // AND: marking an unread record unread answers the same
      const again = await markApplication(request, filed.camille, 'unread')
      expect(again.status()).toBe(200)
      expect(await again.json()).toEqual({ recordId: filed.camille, counts: {}, unread: true })

      // WHEN: he marks it read once more
      expect((await markApplication(request, filed.camille, 'read')).status()).toBe(200)

      // THEN: it reads as read
      expect((await applicationOf(request, filed.camille))['unread']).toBe(false)
    }
  )

  test(
    'API-RECORDS-READ-STATE-012: two readers each read their own state of a record, and no row carries anyone else’s',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the week's applications
      await startServerWithSchema(hiringDesk)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Théo reads Camille's application and Léa reads Hugo's
      await signIn(THEO)
      expect((await markApplication(request, filed.camille, 'read')).status()).toBe(200)
      await signIn(LEA)
      expect((await markApplication(request, filed.hugo, 'read')).status()).toBe(200)

      // THEN: each reads only her own marks
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': true,
        'Hugo Martin': false,
      })
      await signIn(THEO)
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': false,
        'Hugo Martin': true,
      })
      await signIn(INES)
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': true,
        'Hugo Martin': true,
        'Nadia Benali': true,
      })

      // AND: a row carries her own state and nothing about who else read it
      const rows = await applicationsListed(request)
      for (const fields of Object.values(rows)) {
        expect(Object.keys(fields).filter((key) => /read/i.test(key))).toEqual(['unread'])
      }
      const camille = await applicationOf(request, filed.camille)
      expect(Object.keys(camille).filter((key) => /read/i.test(key))).toEqual(['unread'])
    }
  )

  test(
    'API-RECORDS-READ-STATE-013: a reader who may not read a record gets 404 on marking it read or unread, exactly as for one that does not exist, and her attempt changes nobody’s state',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: Inès read Nadia's application, the board's, which a member may not read,
      // and Max, a viewer, may not read applications at all
      await startServerWithSchema(hiringDesk)
      await createAuthenticatedViewer(MAX)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      expect((await markApplication(request, filed.nadia, 'read')).status()).toBe(200)

      // WHEN: Théo, a member, marks Nadia's application unread and read, and a missing one
      await signIn(THEO)
      const hiddenUnread = await markApplication(request, filed.nadia, 'unread')
      const hiddenRead = await markApplication(request, filed.nadia, 'read')
      const missingUnread = await markApplication(request, '999', 'unread')
      const missingRead = await markApplication(request, '999', 'read')

      // THEN: the board's application answers exactly as one that does not exist
      expect(hiddenUnread.status()).toBe(404)
      expect(hiddenRead.status()).toBe(404)
      expect(missingRead.status()).toBe(404)
      expect(await hiddenUnread.text()).toBe(await missingUnread.text())
      expect(await hiddenRead.text()).toBe(await missingRead.text())

      // WHEN: Max, who may not read the table, marks Camille's application read and unread
      await signIn(MAX)
      const deniedRead = await markApplication(request, filed.camille, 'read')
      const deniedUnread = await markApplication(request, filed.camille, 'unread')

      // THEN: both answer 404 with the body of a missing record
      expect(deniedRead.status()).toBe(404)
      expect(deniedUnread.status()).toBe(404)
      expect(await deniedRead.text()).toBe(await missingRead.text())
      expect(await deniedUnread.text()).toBe(await missingUnread.text())

      // AND: no refused attempt wrote a read position: Max's export holds none
      expect(await readPositionsExported(request)).toEqual([])

      // AND: Théo's export holds none either, for the board's record or the missing one
      await signIn(THEO)
      expect(await readPositionsExported(request)).toEqual([])

      // AND: Inès still reads Nadia's application as read, and Camille's as unread
      await signIn(INES)
      expect((await applicationOf(request, filed.nadia))['unread']).toBe(false)
      expect((await applicationOf(request, filed.camille))['unread']).toBe(true)

      // AND: her own export holds her one position, so the export does list positions
      expect(await readPositionsExported(request)).toEqual([
        { table: 'applications', recordId: filed.nadia },
      ])
    }
  )

  test(
    'API-RECORDS-READ-STATE-014: a visitor without an account carries no read state, and her marks are refused like any write without an account, with one answer for every table and record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a public job board on the same applications, which anyone may read,
      // beside the references the studio keeps on its members' side only, and its channels,
      // which do not track reading
      await startServerWithSchema({
        ...hiringDesk,
        tables: [
          channelsTable,
          {
            ...applicationsTable,
            permissions: { ...applicationsTable.permissions, read: 'all' as const },
          },
          {
            id: 4,
            name: 'referee_notes',
            readTracking: true,
            fields: [
              { id: 1, name: 'referee', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'note', type: 'long-text' as const },
            ],
            permissions: {
              read: ['admin', 'member'] as const,
              create: ['admin'] as const,
            },
          },
        ],
      })
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const reference = await request.post('/api/tables/referee_notes/records', {
        data: {
          fields: {
            referee: 'Atelier Duroc',
            note: 'Camille ran our oak line for two years; we would hire her again.',
          },
        },
      })
      expect(reference.status(), await reference.text()).toBe(201)
      const referenceId = String(((await reference.json()) as { readonly id: unknown }).id)
      const channel = await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'atelier' } },
      })
      expect(channel.status(), await channel.text()).toBe(201)
      const channelId = String(((await channel.json()) as { readonly id: unknown }).id)
      // Control: a signed-in member carries her state
      await signIn(LEA)
      expect((await applicationOf(request, filed.camille))['unread']).toBe(true)

      // WHEN: a visitor without an account reads the board
      await signOut()
      const listed = await applicationsListed(request)
      const camille = await applicationOf(request, filed.camille)

      // THEN: the rows are served, Nadia's board application aside, without any read state
      expect(Object.keys(listed).sort()).toEqual(['Camille Roux', 'Hugo Martin'])
      for (const fields of Object.values(listed)) expect(fields).not.toHaveProperty('unread')
      expect(camille['applicant']).toBe('Camille Roux')
      expect(camille).not.toHaveProperty('unread')

      // WHEN: she marks an application of the public board, a reference of the members' side,
      // a channel of a table that does not track reading, and records that do not exist
      const marks = [
        await markApplication(request, filed.camille, 'read'),
        await markApplication(request, filed.camille, 'unread'),
        await markApplication(request, '999', 'read'),
        await request.post(`/api/tables/referee_notes/records/${referenceId}/read`),
        await request.delete(`/api/tables/referee_notes/records/${referenceId}/read`),
        await request.post('/api/tables/referee_notes/records/999/read'),
        await request.post(`/api/tables/channels/records/${channelId}/read`),
      ]

      // THEN: every mark answers 401, with one and the same body: the session gate refuses
      // each before any table or record is looked up, so none reaches a store
      expect(marks.map((mark) => mark.status())).toEqual([401, 401, 401, 401, 401, 401, 401])
      const bodies = await Promise.all(marks.map((mark) => mark.text()))
      expect(new Set(bodies).size).toBe(1)
    }
  )

  test(
    'API-RECORDS-READ-STATE-015: a reader who may not read some fields of a record marks it and reads her state like any other, and no answer carries those fields',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the week's applications, whose expected salary only an admin reads
      await startServerWithSchema(hiringDesk)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Théo, a member, marks Camille's application read
      await signIn(THEO)
      const marked = await markApplication(request, filed.camille, 'read')

      // THEN: the answer holds his state and no field of the record
      expect(marked.status(), await marked.text()).toBe(200)
      const answer = (await marked.json()) as Record<string, unknown>
      expect(Object.keys(answer).sort()).toEqual(['counts', 'recordId', 'unread'])
      expect(answer['unread']).toBe(false)

      // AND: his rows carry his state without the salary
      const camille = await applicationOf(request, filed.camille)
      expect(camille['unread']).toBe(false)
      expect(camille).not.toHaveProperty('expected_salary')
      const rows = await applicationsListed(request)
      expect(rows['Hugo Martin']?.['unread']).toBe(true)
      expect(rows['Hugo Martin']).not.toHaveProperty('expected_salary')

      // AND: Inès, who reads the salary, still reads the application as unread
      await signIn(INES)
      const asInes = await applicationOf(request, filed.camille)
      expect(asInes['expected_salary']).toBe(38_000)
      expect(asInes['unread']).toBe(true)
    }
  )

  test(
    'API-RECORDS-READ-STATE-016: a table that does not track reading carries no read state and answers 404 to both marks, and a channel keeps marking read while refusing a mark unread',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the studio's channels beside applications filed without readTracking
      await startServerWithSchema({
        ...studioChat,
        tables: [channelsTable, messagesTable, untrackedApplicationsTable],
      })
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      const filed = await fileApplications(request)
      await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')

      // WHEN: Léa reads the applications and marks Camille's read and unread
      await signIn(LEA)
      const rows = await applicationsListed(request)
      const read = await markApplication(request, filed.camille, 'read')
      const unread = await markApplication(request, filed.camille, 'unread')
      const missing = await markApplication(request, '999', 'read')

      // THEN: she lists the two applications a member may read, and no row carries a read state
      expect(Object.keys(rows).sort()).toEqual(['Camille Roux', 'Hugo Martin'])
      for (const fields of Object.values(rows)) expect(fields).not.toHaveProperty('unread')

      // AND: both marks answer as for a missing record
      expect(read.status()).toBe(404)
      expect(unread.status()).toBe(404)
      expect(await read.text()).toBe(await missing.text())
      expect(await unread.text()).toBe(await missing.text())

      // WHEN: she marks #atelier read, a channel whose messages declare readState
      const channelRead = await request.post('/api/tables/channels/records/1/read')

      // THEN: it answers its count, with no unread value of its own
      expect(channelRead.status(), await channelRead.text()).toBe(200)
      expect(await channelRead.json()).toEqual({ recordId: '1', counts: { unreadCount: 0 } })
      const channel = await request.get('/api/tables/channels/records/1')
      expect(((await channel.json()) as { readonly fields: object }).fields).not.toHaveProperty(
        'unread'
      )

      // AND: marking the channel unread answers 404, since only its messages track reading
      const channelUnread = await request.delete('/api/tables/channels/records/1/read')
      const missingChannel = await request.delete('/api/tables/channels/records/999/read')
      expect(channelUnread.status()).toBe(404)
      expect(await channelUnread.text()).toBe(await missingChannel.text())
    }
  )

  test(
    'API-RECORDS-READ-STATE-017: a channel that also tracks its own reading carries both its unread count and its unread value, and one mark moves both',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: #atelier tracks reading as a record, and its messages count unread per channel
      await startServerWithSchema({
        ...studioChat,
        tables: [{ ...channelsTable, readTracking: true }, messagesTable],
      })
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await postMessage(request, 1, 'Delivery of the oak boards moved to Monday.')
      await postMessage(request, 1, 'Invoice DV-2026-0142 is paid.')

      // WHEN: Léa reads the channel's row
      await signIn(LEA)
      const before = await request.get('/api/tables/channels/records/1')

      // THEN: it carries both: two unread messages, and the channel itself unread
      const fields = ((await before.json()) as { readonly fields: Record<string, unknown> }).fields
      expect(fields['unreadCount']).toBe(2)
      expect(fields['unread']).toBe(true)

      // WHEN: she marks the channel read
      const marked = await request.post('/api/tables/channels/records/1/read')

      // THEN: both move: no unread message, and the channel read
      expect(marked.status(), await marked.text()).toBe(200)
      expect(await marked.json()).toEqual({
        recordId: '1',
        counts: { unreadCount: 0 },
        unread: false,
      })

      // WHEN: she marks it unread
      const unmarked = await request.delete('/api/tables/channels/records/1/read')

      // THEN: the channel is unread, and every message she may read counts as unread again
      expect(unmarked.status(), await unmarked.text()).toBe(200)
      expect(await unmarked.json()).toEqual({
        recordId: '1',
        counts: { unreadCount: 2 },
        unread: true,
      })
      expect(await unreadCountOf(request, 1)).toBe(2)
    }
  )

  test(
    'API-RECORDS-READ-STATE-018: the records of a declared view carry the reader’s own unread value like the records list, a visitor reading a public view carries none, and a channel’s view rows still carry no unread count',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: the applications still to screen, as a view, one more open to visitors,
      // and the studio's channels with a view of their own
      await startServerWithSchema({
        ...studioChat,
        tables: [
          {
            ...channelsTable,
            views: [{ id: 'all_channels', name: 'All channels' }],
          },
          messagesTable,
          {
            ...applicationsTable,
            views: [
              {
                id: 'to_screen',
                name: 'To screen',
                filters: { and: [{ field: 'stage', operator: 'isEmpty' as const }] },
              },
              {
                id: 'job_board',
                name: 'Job board',
                fields: ['applicant', 'position'],
                filters: {
                  and: [{ field: 'confidentiality', operator: 'equals' as const, value: 'team' }],
                },
                permissions: { public: true as const },
              },
            ],
          },
        ],
      })
      await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      const filed = await fileApplications(request)
      await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')

      // GIVEN: Théo opens the view of those to screen before reading any
      await signIn(THEO)
      const unopened = await request.get('/api/tables/applications/views/to_screen/records')
      expect(unopened.status(), await unopened.text()).toBe(200)

      // WHEN: Théo reads Camille's application, then opens the view again
      expect((await markApplication(request, filed.camille, 'read')).status()).toBe(200)
      const screened = await request.get('/api/tables/applications/views/to_screen/records')

      // THEN: each row of the view carries his own state, as his list does
      expect(screened.status(), await screened.text()).toBe(200)
      const { records } = (await screened.json()) as {
        readonly records: readonly { readonly fields: Record<string, unknown> }[]
      }
      expect(
        Object.fromEntries(
          records.map((record) => [String(record.fields['applicant']), record.fields['unread']])
        )
      ).toEqual({ 'Camille Roux': false, 'Hugo Martin': true })
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': false,
        'Hugo Martin': true,
      })

      // AND: the view's validator moved with his mark, so a revalidated read cannot serve
      // the state from before it
      expect(unopened.headers()['etag']).toBeTruthy()
      expect(screened.headers()['etag']).toBeTruthy()
      expect(screened.headers()['etag']).not.toBe(unopened.headers()['etag'])

      // AND: the answer is his alone: no shared cache may keep it
      expect(screened.headers()['cache-control']).toContain('private')

      // AND: Léa, who read nothing, reads the same view with every row unread
      await signIn(LEA)
      const asLea = await request.get('/api/tables/applications/views/to_screen/records')
      const leaRows = (
        (await asLea.json()) as {
          readonly records: readonly { readonly fields: Record<string, unknown> }[]
        }
      ).records
      expect(leaRows).toHaveLength(2)
      for (const record of leaRows) expect(record.fields['unread']).toBe(true)

      // AND: the channel's view rows carry no unread count, while its record does
      const channelView = await request.get('/api/tables/channels/views/all_channels/records')
      expect(channelView.status(), await channelView.text()).toBe(200)
      const channelRows = (
        (await channelView.json()) as {
          readonly records: readonly { readonly fields: Record<string, unknown> }[]
        }
      ).records
      expect(channelRows.map((record) => record.fields['name'])).toEqual(['atelier'])
      expect(channelRows[0]?.fields).not.toHaveProperty('unreadCount')
      expect(await unreadCountOf(request, 1)).toBe(1)

      // WHEN: a visitor without an account reads the public job board
      await signOut()
      const board = await request.get('/api/tables/applications/views/job_board/records')

      // THEN: she reads its rows without any read state
      expect(board.status(), await board.text()).toBe(200)
      const boardRows = (
        (await board.json()) as {
          readonly records: readonly { readonly fields: Record<string, unknown> }[]
        }
      ).records
      expect(boardRows.map((record) => record.fields['applicant']).sort()).toEqual([
        'Camille Roux',
        'Hugo Martin',
      ])
      for (const record of boardRows) expect(record.fields).not.toHaveProperty('unread')
    }
  )

  test(
    'API-RECORDS-READ-STATE-019: a record in the trash answers both marks as a missing record and writes nothing, and once restored it reads as its reader left it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo read Camille's application, and Hugo's is still unread to him
      await startServerWithSchema({
        ...hiringDesk,
        tables: [
          {
            ...applicationsTable,
            permissions: { ...applicationsTable.permissions, delete: ['admin'] as const },
          },
        ],
      })
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await signIn(THEO)
      expect((await markApplication(request, filed.camille, 'read')).status()).toBe(200)

      // WHEN: Inès moves both applications to the trash
      await signIn(INES)
      expect(
        (await request.delete(`/api/tables/applications/records/${filed.camille}`)).status()
      ).toBe(204)
      expect(
        (await request.delete(`/api/tables/applications/records/${filed.hugo}`)).status()
      ).toBe(204)

      // AND: Théo marks the trashed applications, and one that does not exist
      await signIn(THEO)
      const trashedUnread = await markApplication(request, filed.camille, 'unread')
      const trashedRead = await markApplication(request, filed.hugo, 'read')
      const missingUnread = await markApplication(request, '999', 'unread')
      const missingRead = await markApplication(request, '999', 'read')

      // THEN: each trashed record answers exactly as a missing one
      expect(trashedUnread.status()).toBe(404)
      expect(trashedRead.status()).toBe(404)
      expect(await trashedUnread.text()).toBe(await missingUnread.text())
      expect(await trashedRead.text()).toBe(await missingRead.text())

      // WHEN: Inès restores both applications
      await signIn(INES)
      for (const id of [filed.camille, filed.hugo]) {
        const restored = await request.post(`/api/tables/applications/records/${id}/restore`, {})
        expect(restored.status(), await restored.text()).toBe(200)
      }

      // THEN: Théo reads them as he left them: Camille's read, Hugo's unread
      await signIn(THEO)
      expect(await unreadByApplicant(request)).toEqual({
        'Camille Roux': false,
        'Hugo Martin': true,
      })
    }
  )

  test(
    'API-RECORDS-READ-STATE-020: an application imported or submitted through a form with an unread value is refused or stored without it, never a server error, while the same doors store a plain application, and every stored application starts unread to every reader',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the hiring desk with its application form, and no application yet
      await startServerWithSchema({
        ...hiringDesk,
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply to the studio',
            submitTo: { table: 'applications' },
            fields: [
              { kind: 'table-field', column: 'applicant', label: 'Your name' },
              { kind: 'table-field', column: 'position', label: 'Position' },
              { kind: 'table-field', column: 'confidentiality', label: 'Who may read it' },
            ],
          },
        ],
      })
      await createAuthenticatedMember(THEO)
      await createAuthenticatedAdmin(INES)
      const importOne = (fields: Readonly<Record<string, string | boolean>>) =>
        request.post('/api/tables/applications/records/import', {
          data: { records: [{ fields }], strategy: 'create' },
        })
      const submit = (answers: Readonly<Record<string, string | boolean>>) =>
        request.post('/api/forms/apply/submissions', { data: answers })

      // WHEN: Inès imports a plain application, and an applicant submits a plain one
      const plainImport = await importOne({
        applicant: 'Jules Moreau',
        position: 'Joiner',
        confidentiality: 'team',
      })
      const plainSubmission = await submit({
        applicant: 'Emma Blanc',
        position: 'Finisher',
        confidentiality: 'team',
      })

      // THEN: both doors store them: the control that each door works for this table
      expect(plainImport.status(), await plainImport.text()).toBe(200)
      expect(plainSubmission.status(), await plainSubmission.text()).toBe(201)

      // WHEN: the same doors receive an application whose row says it was already read
      const readImport = await importOne({
        applicant: 'Lucas Petit',
        position: 'Joiner',
        confidentiality: 'team',
        unread: false,
      })
      const readSubmission = await submit({
        applicant: 'Sarah Lemoine',
        position: 'Finisher',
        confidentiality: 'team',
        unread: false,
      })

      // THEN: neither door answers a server error
      expect(readImport.status(), await readImport.text()).toBeLessThan(500)
      expect(readSubmission.status(), await readSubmission.text()).toBeLessThan(500)

      // AND: Inès lists both plain applications, unread to her
      const asInes = await unreadByApplicant(request)
      expect(asInes['Jules Moreau']).toBe(true)
      expect(asInes['Emma Blanc']).toBe(true)

      // AND: a refused application is not stored, and a stored one is unread like any other
      for (const [answer, applicant] of [
        [readImport, 'Lucas Petit'],
        [readSubmission, 'Sarah Lemoine'],
      ] as const) {
        if (answer.status() >= 400) expect(asInes).not.toHaveProperty(applicant)
        else if (applicant in asInes) expect(asInes[applicant]).toBe(true)
      }

      // AND: nobody holds a read position
      expect(await readPositionsExported(request)).toEqual([])

      // AND: Théo lists the same applications, every one unread to him
      await signIn(THEO)
      const asTheo = await unreadByApplicant(request)
      expect(Object.keys(asTheo).sort()).toEqual(Object.keys(asInes).sort())
      expect(Object.keys(asTheo).length).toBeGreaterThanOrEqual(2)
      for (const unread of Object.values(asTheo)) expect(unread).toBe(true)
      expect(await readPositionsExported(request)).toEqual([])
    }
  )

  test(
    'API-RECORDS-READ-STATE-021: a reader who reads a record only through a share marks it read and unread like any record she may read, and once the share ends, or on a record not shared with her, her marks answer as for a missing record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the hiring desk lets members share an application, and Max, a viewer,
      // may not read applications on his own
      await startServerWithSchema({
        ...hiringDesk,
        tables: [
          {
            ...applicationsTable,
            permissions: { ...applicationsTable.permissions, share: ['admin', 'member'] as const },
          },
        ],
      })
      await createAuthenticatedViewer(MAX)
      const filed = await seedHiringDesk({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // AND: Théo shares Camille's application with Max, to read
      await signIn(THEO)
      const shared = await request.post(
        `/api/tables/applications/records/${filed.camille}/shares`,
        { data: { email: MAX.email, level: 'view', notify: false } }
      )
      expect(shared.status(), await shared.text()).toBe(201)
      const shareId = ((await shared.json()) as { readonly share: { readonly id: string } }).share
        .id

      // AND (control): Max lists that one application, unread to him
      await signIn(MAX)
      expect(await unreadByApplicant(request)).toEqual({ 'Camille Roux': true })

      // WHEN: Max marks it read
      const read = await markApplication(request, filed.camille, 'read')

      // THEN: the answer says it is read to him, and his list and export agree
      expect(read.status(), await read.text()).toBe(200)
      expect(await read.json()).toEqual({ recordId: filed.camille, counts: {}, unread: false })
      expect(await unreadByApplicant(request)).toEqual({ 'Camille Roux': false })
      expect(await readPositionsExported(request)).toEqual([
        { table: 'applications', recordId: filed.camille },
      ])

      // WHEN: he marks it unread again
      const unread = await markApplication(request, filed.camille, 'unread')

      // THEN: it is unread to him, and his export holds no position
      expect(unread.status(), await unread.text()).toBe(200)
      expect(await unread.json()).toEqual({ recordId: filed.camille, counts: {}, unread: true })
      expect(await readPositionsExported(request)).toEqual([])

      // WHEN: he marks Hugo's application, which nobody shared with him, and a missing one
      const unsharedRead = await markApplication(request, filed.hugo, 'read')
      const unsharedUnread = await markApplication(request, filed.hugo, 'unread')
      const missingRead = await markApplication(request, '999', 'read')
      const missingUnread = await markApplication(request, '999', 'unread')

      // THEN: Hugo's answers exactly as a record that does not exist
      expect(unsharedRead.status()).toBe(404)
      expect(await unsharedRead.text()).toBe(await missingRead.text())
      expect(await unsharedUnread.text()).toBe(await missingUnread.text())

      // WHEN: Théo ends the share, and Max marks Camille's application read
      await signIn(THEO)
      const revoked = await request.delete(
        `/api/tables/applications/records/${filed.camille}/shares/${shareId}`
      )
      expect(revoked.status(), await revoked.text()).toBe(204)
      await signIn(MAX)
      const afterRevoke = await markApplication(request, filed.camille, 'read')

      // THEN: it answers as a missing record and writes nothing
      expect(afterRevoke.status()).toBe(404)
      expect(await afterRevoke.text()).toBe(await missingRead.text())
      expect(await readPositionsExported(request)).toEqual([])

      // AND: Théo's own state of Camille's application never moved
      await signIn(THEO)
      expect((await applicationOf(request, filed.camille))['unread']).toBe(true)
    }
  )

  test(
    'API-RECORDS-READ-STATE-REGRESSION: members read a channel, each with their own unread count, which never reveals a message they may not read',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
    }) => {
      // Eleven boots: the conversation app serves -002 to -005 and -001; -006 reboots with
      // public channels; -007 and -008 each reboot the live channel on a fresh database;
      // the hiring desk serves -009 to -013, -015 and -019; -014, -016, -017, -018 and
      // -020 and -021 each reboot on a fresh database with the tables they need.
      await test.step('Setup: Inès, Théo and Léa share #atelier', async () => {
        await startServerWithSchema(studioChatWithConversation)
        await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
        await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')
        await signIn(THEO)
        expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
        await signIn(INES)
        await postMessage(request, 1, 'Bring the laser measure, the old one drifts.')
        await postMessage(request, 1, 'Margin on the Lefort job is 18 %.', 'leads')
        await postMessage(request, 1, 'Client asked for oak, not walnut.')
      })

      await test.step('API-RECORDS-READ-STATE-002: two members who last read a channel at different points each read their own unread count', async () => {
        await signIn(THEO)
        expect(await unreadCountOf(request, 1)).toBe(2)
        await signIn(LEA)
        expect(await unreadCountOf(request, 1)).toBe(3)
      })

      await test.step('API-RECORDS-READ-STATE-003: a message the reader may not read is never counted as unread', async () => {
        const listed = (await (await request.get('/api/tables/messages/records')).json()) as {
          readonly records: readonly unknown[]
        }
        expect(listed.records).toHaveLength(3)
      })

      await test.step('API-RECORDS-READ-STATE-004: a reader’s own messages never count as unread to her', async () => {
        await postMessage(request, 1, 'I will bring the oak samples.')
        expect(await unreadCountOf(request, 1)).toBe(3)
      })

      await test.step('API-RECORDS-READ-STATE-005: marking a channel read answers its counts after the move, and a channel the reader may not read answers 404 like one that does not exist', async () => {
        await signIn(LEA)
        const marked = await request.post('/api/tables/channels/records/1/read')
        expect(marked.status()).toBe(200)
        expect(await marked.json()).toEqual({ recordId: '1', counts: { unreadCount: 0 } })
        const missing = await request.post('/api/tables/channels/records/999/read')
        expect(missing.status()).toBe(404)
      })

      await test.step('API-RECORDS-READ-STATE-001: opening a channel shows a New marker above the messages posted since the reader last read it, and her unread count drops to zero', async () => {
        await signIn(THEO)
        expect(await unreadCountOf(request, 1)).toBe(3)
        await page.goto('/channels/1')
        const log = page.getByRole('log')
        await expect(log.getByText('I will bring the oak samples.')).toBeVisible()
        const drawn = await log.innerText()
        const read = drawn.indexOf('The Lefort kitchen survey is on Thursday.')
        const marker = drawn.indexOf('New')
        const firstUnread = drawn.indexOf('Bring the laser measure, the old one drifts.')
        expect(read).toBeGreaterThanOrEqual(0)
        expect(marker).toBeGreaterThan(read)
        expect(firstUnread).toBeGreaterThan(marker)
        await expect.poll(() => unreadCountOf(request, 1), { timeout: 10_000 }).toBe(0)
      })

      await test.step('API-RECORDS-READ-STATE-006: a parent read without a reader carries no unread count', async () => {
        await startServerWithSchema(
          {
            ...studioChat,
            tables: [
              {
                ...channelsTable,
                permissions: { read: 'all' as const, create: ['admin'] as const },
              },
              messagesTable,
            ],
          },
          { freshDatabase: true }
        )
        await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
        await postMessage(request, 1, 'Open day on Saturday, everyone welcome.')
        await signOut()
        const read = await request.get('/api/tables/channels/records/1')
        expect(read.status()).toBe(200)
        expect(((await read.json()) as { readonly fields: object }).fields).not.toHaveProperty(
          'unreadCount'
        )
      })

      const live = {
        page,
        request,
        startServerWithSchema: (app: AppEncoded) =>
          startServerWithSchema(app, { freshDatabase: true }),
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }

      await test.step('API-RECORDS-READ-STATE-007: a message another member posts redraws the channel with the New marker still above the same message', async () => {
        const log = await openLiveChannelWithUnread(live)
        const opened = await frameDigestOf(page)
        const ines = await openInesContext(browser, page)
        await postMessage(ines.request, 1, 'The van is booked for 8 am.')
        await expect(log.getByText('The van is booked for 8 am.')).toBeVisible()
        await expect.poll(() => frameDigestOf(page)).not.toBe(opened)
        await expectNewMarkerAboveFirstUnread(log)
        await ines.close()
      })

      await test.step('API-RECORDS-READ-STATE-008: the reader sending a message keeps the New marker, and a reload draws it from her new read position', async () => {
        const log = await openLiveChannelWithUnread(live)
        const opened = await frameDigestOf(page)
        const composer = page.getByRole('textbox', { name: 'Message' })
        await composer.fill('I will bring the oak samples.')
        await composer.press('Enter')
        await expect(log.getByText('I will bring the oak samples.')).toBeVisible()
        await expect.poll(() => frameDigestOf(page)).not.toBe(opened)
        await expectNewMarkerAboveFirstUnread(log)
        await page.reload()
        await expect(log.getByText('I will bring the oak samples.')).toBeVisible()
        await expect(log.getByText('New', { exact: true })).toHaveCount(0)
      })

      const fresh = (app: AppEncoded) => startServerWithSchema(app, { freshDatabase: true })
      const seeds = { request, createAuthenticatedAdmin, createAuthenticatedMember }
      let filed: Applications | undefined
      const ids = (): Applications => {
        expect(filed).toBeDefined()
        return filed as Applications
      }
      // Seven steps share the hiring desk and change reader sixteen times: each reader
      // signs in once, which keeps the whole boot under the limit of twenty sign-ins.
      const actAs = switchBetweenPeople(page.context(), signIn)

      await test.step('API-RECORDS-READ-STATE-009: on a table that tracks reading, every record is unread to a signed-in reader until she marks it read, in her list and in each record', async () => {
        await fresh({
          ...hiringDesk,
          tables: [
            {
              ...applicationsTable,
              permissions: { ...applicationsTable.permissions, delete: ['admin'] as const },
            },
          ],
        } as AppEncoded)
        filed = await seedHiringDesk(seeds)
        await actAs(THEO)
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': true,
          'Hugo Martin': true,
        })
        expect((await applicationOf(request, ids().camille))['unread']).toBe(true)
        await actAs(INES)
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': true,
          'Hugo Martin': true,
          'Nadia Benali': true,
        })
      })

      await test.step('API-RECORDS-READ-STATE-010: marking a record read answers it read, her rows then read it as read, and a colleague updating it later leaves it read', async () => {
        await actAs(THEO)
        const marked = await markApplication(request, ids().camille, 'read')
        expect(marked.status(), await marked.text()).toBe(200)
        expect(await marked.json()).toEqual({ recordId: ids().camille, counts: {}, unread: false })
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': false,
          'Hugo Martin': true,
        })
        const again = await markApplication(request, ids().camille, 'read')
        expect(await again.json()).toEqual({ recordId: ids().camille, counts: {}, unread: false })
        await actAs(INES)
        const moved = await request.patch(`/api/tables/applications/records/${ids().camille}`, {
          data: { fields: { stage: 'Interview' } },
        })
        expect(moved.status(), await moved.text()).toBe(200)
        await actAs(THEO)
        const camille = await applicationOf(request, ids().camille)
        expect(camille['stage']).toBe('Interview')
        expect(camille['unread']).toBe(false)
      })

      await test.step('API-RECORDS-READ-STATE-011: marking a read record unread answers it unread, her rows read it as unread again, and it can be marked read once more', async () => {
        const unmarked = await markApplication(request, ids().camille, 'unread')
        expect(unmarked.status(), await unmarked.text()).toBe(200)
        expect(await unmarked.json()).toEqual({ recordId: ids().camille, counts: {}, unread: true })
        expect((await applicationOf(request, ids().camille))['unread']).toBe(true)
        const again = await markApplication(request, ids().camille, 'unread')
        expect(await again.json()).toEqual({ recordId: ids().camille, counts: {}, unread: true })
        expect((await markApplication(request, ids().camille, 'read')).status()).toBe(200)
        expect((await applicationOf(request, ids().camille))['unread']).toBe(false)
      })

      await test.step('API-RECORDS-READ-STATE-012: two readers each read their own state of a record, and no row carries anyone else’s', async () => {
        await actAs(LEA)
        expect((await markApplication(request, ids().hugo, 'read')).status()).toBe(200)
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': true,
          'Hugo Martin': false,
        })
        await actAs(THEO)
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': false,
          'Hugo Martin': true,
        })
        await actAs(INES)
        for (const fields of Object.values(await applicationsListed(request))) {
          expect(Object.keys(fields).filter((key) => /read/i.test(key))).toEqual(['unread'])
          expect(fields['unread']).toBe(true)
        }
      })

      await test.step('API-RECORDS-READ-STATE-015: a reader who may not read some fields of a record marks it and reads her state like any other, and no answer carries those fields', async () => {
        await actAs(THEO)
        const marked = await markApplication(request, ids().camille, 'read')
        expect(Object.keys((await marked.json()) as object).sort()).toEqual([
          'counts',
          'recordId',
          'unread',
        ])
        const camille = await applicationOf(request, ids().camille)
        expect(camille['unread']).toBe(false)
        expect(camille).not.toHaveProperty('expected_salary')
        await actAs(INES)
        const asInes = await applicationOf(request, ids().camille)
        expect(asInes['expected_salary']).toBe(38_000)
        expect(asInes['unread']).toBe(true)
      })

      await test.step('API-RECORDS-READ-STATE-013: a reader who may not read a record gets 404 on marking it read or unread, exactly as for one that does not exist, and her attempt changes nobody’s state', async () => {
        expect((await markApplication(request, ids().nadia, 'read')).status()).toBe(200)
        await createAuthenticatedViewer(MAX)
        await actAs(THEO)
        const hiddenUnread = await markApplication(request, ids().nadia, 'unread')
        const hiddenRead = await markApplication(request, ids().nadia, 'read')
        const missingUnread = await markApplication(request, '999', 'unread')
        const missingRead = await markApplication(request, '999', 'read')
        expect([hiddenUnread.status(), hiddenRead.status()]).toEqual([404, 404])
        expect(await hiddenUnread.text()).toBe(await missingUnread.text())
        expect(await hiddenRead.text()).toBe(await missingRead.text())
        await actAs(MAX)
        const deniedRead = await markApplication(request, ids().camille, 'read')
        const deniedUnread = await markApplication(request, ids().camille, 'unread')
        expect([deniedRead.status(), deniedUnread.status()]).toEqual([404, 404])
        expect(await deniedRead.text()).toBe(await missingRead.text())
        expect(await deniedUnread.text()).toBe(await missingUnread.text())
        await actAs(INES)
        expect((await applicationOf(request, ids().nadia))['unread']).toBe(false)
        expect((await applicationOf(request, ids().camille))['unread']).toBe(true)
      })

      await test.step('API-RECORDS-READ-STATE-019: a record in the trash answers both marks as a missing record and writes nothing, and once restored it reads as its reader left it', async () => {
        for (const id of [ids().camille, ids().hugo]) {
          expect((await request.delete(`/api/tables/applications/records/${id}`)).status()).toBe(
            204
          )
        }
        await actAs(THEO)
        const trashedUnread = await markApplication(request, ids().camille, 'unread')
        const trashedRead = await markApplication(request, ids().hugo, 'read')
        expect([trashedUnread.status(), trashedRead.status()]).toEqual([404, 404])
        expect(await trashedUnread.text()).toBe(
          await (await markApplication(request, '999', 'unread')).text()
        )
        expect(await trashedRead.text()).toBe(
          await (await markApplication(request, '999', 'read')).text()
        )
        await actAs(INES)
        for (const id of [ids().camille, ids().hugo]) {
          const restored = await request.post(`/api/tables/applications/records/${id}/restore`, {})
          expect(restored.status(), await restored.text()).toBe(200)
        }
        await actAs(THEO)
        expect(await unreadByApplicant(request)).toEqual({
          'Camille Roux': false,
          'Hugo Martin': true,
        })
      })

      await test.step('API-RECORDS-READ-STATE-014: a visitor without an account carries no read state, and her marks are refused like any write without an account, with one answer for every table and record', async () => {
        await fresh({
          ...hiringDesk,
          tables: [
            channelsTable,
            {
              ...applicationsTable,
              permissions: { ...applicationsTable.permissions, read: 'all' as const },
            },
          ],
        } as AppEncoded)
        const board = await seedHiringDesk(seeds)
        const channel = await request.post('/api/tables/channels/records', {
          data: { fields: { name: 'atelier' } },
        })
        expect(channel.status(), await channel.text()).toBe(201)
        await signIn(LEA)
        expect((await applicationOf(request, board.camille))['unread']).toBe(true)
        await signOut()
        const listed = await applicationsListed(request)
        expect(Object.keys(listed).sort()).toEqual(['Camille Roux', 'Hugo Martin'])
        for (const fields of Object.values(listed)) expect(fields).not.toHaveProperty('unread')
        const marks = [
          await markApplication(request, board.camille, 'read'),
          await markApplication(request, board.camille, 'unread'),
          await markApplication(request, '999', 'read'),
          await request.post('/api/tables/channels/records/1/read'),
        ]
        expect(marks.map((mark) => mark.status())).toEqual([401, 401, 401, 401])
        expect(new Set(await Promise.all(marks.map((mark) => mark.text()))).size).toBe(1)
      })

      await test.step('API-RECORDS-READ-STATE-016: a table that does not track reading carries no read state and answers 404 to both marks, and a channel keeps marking read while refusing a mark unread', async () => {
        await fresh({
          ...studioChat,
          tables: [channelsTable, messagesTable, untrackedApplicationsTable],
        } as AppEncoded)
        await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
        const untracked = await fileApplications(request)
        await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')
        await signIn(LEA)
        for (const fields of Object.values(await applicationsListed(request))) {
          expect(fields).not.toHaveProperty('unread')
        }
        const read = await markApplication(request, untracked.camille, 'read')
        const missing = await markApplication(request, '999', 'read')
        expect(read.status()).toBe(404)
        expect(await read.text()).toBe(await missing.text())
        const channelRead = await request.post('/api/tables/channels/records/1/read')
        expect(await channelRead.json()).toEqual({ recordId: '1', counts: { unreadCount: 0 } })
        const channelUnread = await request.delete('/api/tables/channels/records/1/read')
        expect(channelUnread.status()).toBe(404)
        expect(await channelUnread.text()).toBe(
          await (await request.delete('/api/tables/channels/records/999/read')).text()
        )
      })

      await test.step('API-RECORDS-READ-STATE-017: a channel that also tracks its own reading carries both its unread count and its unread value, and one mark moves both', async () => {
        await fresh({
          ...studioChat,
          tables: [{ ...channelsTable, readTracking: true }, messagesTable],
        } as AppEncoded)
        await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
        await postMessage(request, 1, 'Delivery of the oak boards moved to Monday.')
        await postMessage(request, 1, 'Invoice DV-2026-0142 is paid.')
        await signIn(LEA)
        const before = await request.get('/api/tables/channels/records/1')
        const fields = ((await before.json()) as { readonly fields: Record<string, unknown> })
          .fields
        expect([fields['unreadCount'], fields['unread']]).toEqual([2, true])
        const marked = await request.post('/api/tables/channels/records/1/read')
        expect(await marked.json()).toEqual({
          recordId: '1',
          counts: { unreadCount: 0 },
          unread: false,
        })
        const unmarked = await request.delete('/api/tables/channels/records/1/read')
        expect(await unmarked.json()).toEqual({
          recordId: '1',
          counts: { unreadCount: 2 },
          unread: true,
        })
      })

      await test.step('API-RECORDS-READ-STATE-018: the records of a declared view carry the reader’s own unread value like the records list, a visitor reading a public view carries none, and a channel’s view rows still carry no unread count', async () => {
        await fresh({
          ...studioChat,
          tables: [
            { ...channelsTable, views: [{ id: 'all_channels', name: 'All channels' }] },
            messagesTable,
            {
              ...applicationsTable,
              views: [
                {
                  id: 'to_screen',
                  name: 'To screen',
                  filters: { and: [{ field: 'stage', operator: 'isEmpty' as const }] },
                },
                {
                  id: 'job_board',
                  name: 'Job board',
                  fields: ['applicant', 'position'],
                  filters: {
                    and: [{ field: 'confidentiality', operator: 'equals' as const, value: 'team' }],
                  },
                  permissions: { public: true as const },
                },
              ],
            },
          ],
        } as AppEncoded)
        await seedStudio({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
        const viewed = await fileApplications(request)
        await postMessage(request, 1, 'The Lefort kitchen survey is on Thursday.')
        await signIn(THEO)
        const unopened = await request.get('/api/tables/applications/views/to_screen/records')
        expect((await markApplication(request, viewed.camille, 'read')).status()).toBe(200)
        const screened = await request.get('/api/tables/applications/views/to_screen/records')
        const { records } = (await screened.json()) as {
          readonly records: readonly { readonly fields: Record<string, unknown> }[]
        }
        expect(
          Object.fromEntries(
            records.map((record) => [String(record.fields['applicant']), record.fields['unread']])
          )
        ).toEqual({ 'Camille Roux': false, 'Hugo Martin': true })
        expect(screened.headers()['etag']).not.toBe(unopened.headers()['etag'])
        expect(screened.headers()['cache-control']).toContain('private')
        const channelView = await request.get('/api/tables/channels/views/all_channels/records')
        const channelRows = (
          (await channelView.json()) as {
            readonly records: readonly { readonly fields: Record<string, unknown> }[]
          }
        ).records
        expect(channelRows[0]?.fields).not.toHaveProperty('unreadCount')
        await signOut()
        const board = await request.get('/api/tables/applications/views/job_board/records')
        expect(board.status(), await board.text()).toBe(200)
        const boardRows = (
          (await board.json()) as {
            readonly records: readonly { readonly fields: Record<string, unknown> }[]
          }
        ).records
        expect(boardRows).toHaveLength(2)
        for (const record of boardRows) expect(record.fields).not.toHaveProperty('unread')
      })

      await test.step('API-RECORDS-READ-STATE-020: an application imported or submitted through a form with an unread value is refused or stored without it, never a server error, while the same doors store a plain application, and every stored application starts unread to every reader', async () => {
        await fresh({
          ...hiringDesk,
          forms: [
            {
              id: 1,
              name: 'apply',
              title: 'Apply to the studio',
              submitTo: { table: 'applications' },
              fields: [
                { kind: 'table-field', column: 'applicant', label: 'Your name' },
                { kind: 'table-field', column: 'position', label: 'Position' },
                { kind: 'table-field', column: 'confidentiality', label: 'Who may read it' },
              ],
            },
          ],
        } as AppEncoded)
        await createAuthenticatedMember(THEO)
        await createAuthenticatedAdmin(INES)
        const imported = await request.post('/api/tables/applications/records/import', {
          data: {
            records: [
              {
                fields: { applicant: 'Jules Moreau', position: 'Joiner', confidentiality: 'team' },
              },
            ],
            strategy: 'create',
          },
        })
        expect(imported.status(), await imported.text()).toBe(200)
        const readImport = await request.post('/api/tables/applications/records/import', {
          data: {
            records: [
              {
                fields: {
                  applicant: 'Lucas Petit',
                  position: 'Joiner',
                  confidentiality: 'team',
                  unread: false,
                },
              },
            ],
            strategy: 'create',
          },
        })
        const readSubmission = await request.post('/api/forms/apply/submissions', {
          data: {
            applicant: 'Sarah Lemoine',
            position: 'Finisher',
            confidentiality: 'team',
            unread: false,
          },
        })
        expect(readImport.status(), await readImport.text()).toBeLessThan(500)
        expect(readSubmission.status(), await readSubmission.text()).toBeLessThan(500)
        const asInes = await unreadByApplicant(request)
        expect(asInes['Jules Moreau']).toBe(true)
        for (const unread of Object.values(asInes)) expect(unread).toBe(true)
        expect(await readPositionsExported(request)).toEqual([])
        await signIn(THEO)
        for (const unread of Object.values(await unreadByApplicant(request))) {
          expect(unread).toBe(true)
        }
      })

      await test.step('API-RECORDS-READ-STATE-021: a reader who reads a record only through a share marks it read and unread like any record she may read, and once the share ends, or on a record not shared with her, her marks answer as for a missing record', async () => {
        await fresh({
          ...hiringDesk,
          tables: [
            {
              ...applicationsTable,
              permissions: {
                ...applicationsTable.permissions,
                share: ['admin', 'member'] as const,
              },
            },
          ],
        } as AppEncoded)
        await createAuthenticatedViewer(MAX)
        const desk = await seedHiringDesk(seeds)
        await signIn(THEO)
        const shared = await request.post(
          `/api/tables/applications/records/${desk.camille}/shares`,
          { data: { email: MAX.email, level: 'view', notify: false } }
        )
        expect(shared.status(), await shared.text()).toBe(201)
        const shareId = ((await shared.json()) as { readonly share: { readonly id: string } }).share
          .id
        await signIn(MAX)
        expect(await unreadByApplicant(request)).toEqual({ 'Camille Roux': true })
        const read = await markApplication(request, desk.camille, 'read')
        expect(await read.json()).toEqual({ recordId: desk.camille, counts: {}, unread: false })
        expect(await unreadByApplicant(request)).toEqual({ 'Camille Roux': false })
        const unread = await markApplication(request, desk.camille, 'unread')
        expect(await unread.json()).toEqual({ recordId: desk.camille, counts: {}, unread: true })
        const missing = await markApplication(request, '999', 'read')
        const unshared = await markApplication(request, desk.hugo, 'read')
        expect(unshared.status()).toBe(404)
        expect(await unshared.text()).toBe(await missing.text())
        await signIn(THEO)
        const revoked = await request.delete(
          `/api/tables/applications/records/${desk.camille}/shares/${shareId}`
        )
        expect(revoked.status(), await revoked.text()).toBe(204)
        await signIn(MAX)
        const afterRevoke = await markApplication(request, desk.camille, 'read')
        expect(afterRevoke.status()).toBe(404)
        expect(await afterRevoke.text()).toBe(await missing.text())
        expect(await readPositionsExported(request)).toEqual([])
      })
    }
  )
})
