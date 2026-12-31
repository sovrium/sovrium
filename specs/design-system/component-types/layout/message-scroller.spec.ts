/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'

/**
 * E2E specs for the `message-scroller` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-MESSAGE-SCROLLER
 * Reference: shadcn/ui Message Scroller
 * Source: src/domain/models/app/pages/components/component-types/layout/message-scroller.ts
 *
 * A conversation's scroll frame: a fixed-height region holding turns and
 * inline notes, exposed as a log of additions, that opens at the latest turn
 * unless told to open at the first. Only turns and notes go inside it, and a
 * frame with no height is refused at validation.
 *
 * The thread below is twelve turns in a 320px frame, long enough that the
 * first and the last turn can never both be in view: "opens at the end" is
 * then a fact about which turn intersects the frame, not about a style.
 *
 * From -006 the frame is BOUND to a table (`dataSource`, `authorField`, `dayField`) and its
 * children are the anatomy of one turn: -006 to -010 for the bound conversation, -011 and -012 for
 * a turn's reply summary, -013 to -015 for link previews in a bubble, whose oracle is the mock
 * server's request log with the outbound guard ON.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-message-scroller-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The message-scroller component type' },
      components,
    },
  ],
})

/** Validate a JSON config through the real CLI, cleaning the temp file up whatever happens. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const QUESTIONS = [
  'Can the September invoice be split in two?',
  'Should the second one carry the workshop line?',
  'Is the purchase order number required on both?',
  'Can it go to the accounts address instead of mine?',
  'Will the VAT line show the reduced rate?',
  'Does the due date stay the same?',
]

/** Twelve turns: a client question, then a support answer, six times. */
const supportThread = QUESTIONS.flatMap((question, index) => [
  {
    type: 'message',
    author: 'Léa Moreau',
    timestamp: `2026-10-12T09:${String(index * 2).padStart(2, '0')}:00Z`,
    children: [{ type: 'bubble', content: question }],
  },
  {
    type: 'message',
    author: 'Support',
    align: 'end',
    timestamp: `2026-10-12T09:${String(index * 2 + 1).padStart(2, '0')}:00Z`,
    children: [{ type: 'bubble', content: `Answer ${index + 1}: yes, that is done.` }],
  },
])

const scroller = (extra: Record<string, unknown> = {}) => ({
  type: 'message-scroller',
  height: '320px',
  props: { 'data-testid': 'thread-frame' },
  children: [{ type: 'marker', content: 'Today', variant: 'separator' }, ...supportThread],
  ...extra,
})

/**
 * The scroll range and position of the element that actually scrolls inside
 * the frame: the frame itself or one of its descendants, whichever lets its
 * content overflow. `null` when nothing inside the frame scrolls. Reading the
 * scrolling element, rather than assuming it is the `log`, keeps the criteria
 * about behaviour: an inner log that never scrolls would otherwise read as
 * "at the top" and "at the bottom" at once.
 */
const scrollStateOf = (frame: Locator) =>
  frame.evaluate((root) => {
    const viewport = [root, ...Array.from(root.querySelectorAll('*'))].find((el) => {
      const overflow = getComputedStyle(el).overflowY
      return (overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight + 1
    })
    return viewport === undefined
      ? null
      : { range: viewport.scrollHeight - viewport.clientHeight, top: viewport.scrollTop }
  })

/** Distance from the bottom of the scroll range; Infinity when nothing scrolls. */
const distanceFromEnd = async (frame: Locator): Promise<number> => {
  const state = await scrollStateOf(frame)
  return state === null ? Number.POSITIVE_INFINITY : state.range - state.top
}

/** Scroll position from the top; -1 when nothing scrolls. */
const distanceFromStart = async (frame: Locator): Promise<number> =>
  (await scrollStateOf(frame))?.top ?? -1

/** Whether a turn's box intersects the scroll frame's visible box. */
const isInFrame = async (frame: Locator, turn: Locator): Promise<boolean> => {
  const frameBox = await frame.boundingBox()
  const turnBox = await turn.boundingBox()
  if (!frameBox || !turnBox) return false
  return turnBox.y < frameBox.y + frameBox.height && turnBox.y + turnBox.height > frameBox.y
}

// ─── The bound conversation ─────────────────────────────────────────────────
//
// From -006 on, the frame is bound to the `messages` table of a bookbinding
// workshop's chat and draws one turn per record. Its children are the anatomy
// of ONE turn, resolving `$record.*`. The readers are members who signed up;
// each spec seeds its messages with SQL at fixed instants, so "oldest first"
// and "a new day" are facts about the data rather than about the clock.

const PASSWORD = 'Reliure-Atelier-2026'

const CAMILLE = {
  email: 'camille.martin@atelier-marceau.example',
  name: 'Camille Martin',
  password: PASSWORD,
}
const YANIS = {
  email: 'yanis.benali@atelier-marceau.example',
  name: 'Yanis Benali',
  password: PASSWORD,
}
const LEA = { email: 'lea.moreau@atelier-marceau.example', name: 'Léa Moreau', password: PASSWORD }
const INES = {
  email: 'ines.garnier@atelier-marceau.example',
  name: 'Inès Garnier',
  password: PASSWORD,
}

/** The channel's messages: who wrote them and when are stamped by the server. */
const messagesTable = (options: { readonly moderatedAudience?: boolean } = {}) => ({
  id: 1,
  name: 'messages',
  fields: [
    { id: 1, name: 'body', type: 'long-text' as const, required: true },
    { id: 2, name: 'channel', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'audience', type: 'single-line-text' as const },
    { id: 4, name: 'author', type: 'created-by' as const },
    { id: 5, name: 'created_at', type: 'created-at' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    comment: 'authenticated' as const,
  },
  ...(options.moderatedAudience === true
    ? {
        rowLevelPermissions: {
          read: { when: { field: 'audience', operator: 'eq' as const, value: 'channel' } },
        },
      }
    : {}),
})

/** The bound frame: the #atelier channel, oldest first, following its table live. */
const boundFeed = (turn: Record<string, unknown> = {}, bubble: Record<string, unknown> = {}) => ({
  type: 'message-scroller',
  height: '320px',
  autoScroll: true,
  props: { id: 'channel-feed', 'data-testid': 'channel-feed' },
  dataSource: {
    table: 'messages',
    filter: [{ field: 'channel', operator: 'eq', value: 'atelier' }],
    sort: [{ field: 'created_at', direction: 'asc' }],
  },
  authorField: 'author',
  dayField: 'created_at',
  children: [
    {
      type: 'message',
      timestamp: '$record.created_at',
      ...turn,
      children: [{ type: 'bubble', content: '$record.body', ...bubble }],
    },
  ],
})

const channelApp = (
  feed: Record<string, unknown>,
  options: { readonly moderatedAudience?: boolean } = {}
) => ({
  name: 'atelier-marceau-chat',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [messagesTable(options)],
  pages: [
    {
      name: 'atelier',
      path: '/channels/atelier',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: '#atelier', description: 'The workshop channel' },
      components: [feed],
    },
  ],
})

/** One seeded message: its text, its author's user id and the instant it was posted. */
interface SeededMessage {
  readonly body: string
  readonly author: string
  readonly at: string
  readonly channel?: string
  readonly audience?: string
}

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`

/** Insert messages exactly as written, in the order given — not the order they were posted. */
const seedMessages = async (
  executeQuery: (sql: string) => Promise<unknown>,
  messages: readonly SeededMessage[]
): Promise<void> => {
  for (const message of messages) {
    await executeQuery(
      `INSERT INTO messages (body, channel, audience, author, created_at) VALUES (${sqlText(message.body)}, ${sqlText(message.channel ?? 'atelier')}, ${sqlText(message.audience ?? 'channel')}, ${sqlText(message.author)}, ${sqlText(message.at)})`
    )
  }
}

/** The text of every bubble in the frame, in document order. */
const bubbleTexts = (frame: Locator, bodies: readonly string[]) =>
  frame.evaluate(
    (root, wanted) =>
      Array.from(root.querySelectorAll('*'))
        .filter((el) => el.children.length === 0 && wanted.includes((el.textContent ?? '').trim()))
        .map((el) => (el.textContent ?? '').trim()),
    [...bodies]
  )

/**
 * A second reader at another desk: a browser context of its own on the same
 * server, signed in as `member`. The caller closes it.
 */
const openSignedInContext = async (
  browser: Browser,
  page: Page,
  member: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: member.email, password: member.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** Where a turn's bubble sits across the frame: its left and right gaps to the frame's edges. */
const gapsInFrame = async (frame: Locator, bubble: Locator) => {
  const frameBox = await frame.boundingBox()
  const bubbleBox = await bubble.boundingBox()
  if (!frameBox || !bubbleBox) throw new Error('the frame or the bubble is not drawn')
  return {
    start: bubbleBox.x - frameBox.x,
    end: frameBox.x + frameBox.width - (bubbleBox.x + bubbleBox.width),
  }
}

// ─── Link previews ──────────────────────────────────────────────────────────
//
// THE ORACLE IS THE MOCK SERVER'S LOG, not the absence of a card: an address
// the server never fetched and an address it fetched and failed to parse both
// draw no card, and only the first is the security property. The pages the
// server must reach are served by the mock server, and a request it must never
// make points at the mock server too — on loopback — so the log says which
// requests left the process.
//
// THE GUARD IS ON. `specs/global-setup.ts` relaxes the outbound guard so other
// suites can reach loopback helpers; every link-preview boot blanks that
// opt-out. A public page is then reached under a NAME the guard accepts,
// `journal-des-metiers.example` (RFC 2606 reserves `.example`, so it never
// resolves), sent through the mock server as an HTTP proxy, while `NO_PROXY`
// keeps every loopback spelling direct — so a loopback address, as a first URL
// or as a redirect hop, is judged by the guard as itself. The same harness
// `specs/security/outbound-ssrf-surfaces.spec.ts` uses for the http action.

const PUBLIC_LOOKING_HOST = 'journal-des-metiers.example'

/** Every loopback spelling the server reaches directly, never through the proxy. */
const DIRECT_HOSTS = 'localhost,127.0.0.1,::1'

const guardedBehindProxy = (mockServer: MockServer) => {
  const proxy = new URL(mockServer.getApiUrl('')).origin
  return {
    env: {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
      HTTP_PROXY: proxy,
      http_proxy: proxy,
      NO_PROXY: DIRECT_HOSTS,
      no_proxy: DIRECT_HOSTS,
    },
  }
}

/** A mock-server address, its loopback literal rewritten to the public-looking name. */
const viaPublicHost = (url: string): string =>
  url.replace('://127.0.0.1:', `://${PUBLIC_LOOKING_HOST}:`)

/** How many requests the mock server recorded on a path. */
const hitsOn = async (mockServer: MockServer, path: string): Promise<number> =>
  (await mockServer.getApiRequests()).filter((r) => r.path.endsWith(`/${path}`)).length

/** A page's `<head>` as an article page carries it, with its Open Graph tags. */
const articleHtml = (meta: {
  readonly title: string
  readonly description: string
  readonly siteName: string
  readonly image: string
}): Uint8Array =>
  new TextEncoder().encode(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<title>${meta.title} | ${meta.siteName}</title>
<meta property="og:title" content="${meta.title}">
<meta property="og:description" content="${meta.description}">
<meta property="og:site_name" content="${meta.siteName}">
<meta property="og:image" content="${meta.image}">
</head><body><article><h1>${meta.title}</h1><p>${meta.description}</p></article></body></html>`)

/** Post a message as the signed-in reader, through the records API. */
const postMessage = async (page: Page, body: string): Promise<string> => {
  const created = await page.request.post('/api/tables/messages/records', {
    data: { fields: { body, channel: 'atelier', audience: 'channel' } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-MESSAGE-SCROLLER: message-scroller', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-001: should take the declared height, scroll inside it and expose a log of additions',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A twelve-turn support thread in a 320px frame
      await startServerWithSchema(buildApp([scroller()]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const log = page.getByRole('log')

      // THEN: The conversation is one log that announces additions
      await expect(log).toHaveCount(1)
      await expect(log).toHaveAttribute('aria-relevant', 'additions')

      // AND: The frame is the declared height and its content overflows it,
      // so the thread scrolls inside the frame rather than growing the page
      const frame = page.getByTestId('thread-frame')
      expect((await frame.boundingBox())?.height).toBeCloseTo(320, 0)
      expect((await scrollStateOf(frame))?.range ?? 0).toBeGreaterThan(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-002: should open at the end with the latest turn in view and the first scrolled out',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The support thread with no scroll position declared
      await startServerWithSchema(buildApp([scroller()]))

      // WHEN: The page is opened and the frame has mounted
      await page.goto('/kit')
      const frame = page.getByTestId('thread-frame')

      // THEN: The scroll sits at the bottom of its range …
      await expect.poll(() => distanceFromEnd(frame)).toBeLessThan(2)

      // … the latest reply is what the reader sees, and the first question is not
      expect(await isInFrame(frame, page.getByText('Answer 6: yes, that is done.'))).toBe(true)
      expect(await isInFrame(frame, page.getByText(QUESTIONS[0] ?? ''))).toBe(false)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-003: should open at the first turn when the scroll position is start',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same thread, declared as a transcript read from the top
      await startServerWithSchema(buildApp([scroller({ defaultScrollPosition: 'start' })]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const frame = page.getByTestId('thread-frame')

      // THEN: The scroll is at the top and the first question is in view
      await expect.poll(() => distanceFromStart(frame)).toBe(0)
      expect(await isInFrame(frame, page.getByText(QUESTIONS[0] ?? ''))).toBe(true)
      expect(await isInFrame(frame, page.getByText('Answer 6: yes, that is done.'))).toBe(false)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-004: should refuse a child that is neither a message nor a marker and name both',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A frame an author tried to put a reply form inside
      const config = buildApp([
        {
          type: 'message-scroller',
          height: '320px',
          children: [
            {
              type: 'message',
              author: 'Léa Moreau',
              children: [{ type: 'bubble', content: 'Can the invoice be split?' }],
            },
            { type: 'text', element: 'p', content: 'Type your reply below' },
          ],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, and the message names the two types a frame holds
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('message-scroller')
      expect(result.stderr).toContain('marker')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-005: should refuse a frame with no height and name the key',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A frame with turns and no height to scroll within
      const config = buildApp([
        {
          type: 'message-scroller',
          children: [{ type: 'marker', content: 'Today', variant: 'separator' }],
        },
      ])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the missing height
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('height')
    }
  )

  // ─── The bound conversation ───────────────────────────────────────────────
  //
  // -006 and -010 read the server-drawn copies of a bound container's expansion; -007 to -009 read
  // the browser-drawn frame (live additions, day markers, own-side turns and author runs).

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-006: should draw one turn per message of the bound channel, oldest first and the latest at the end',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the #atelier channel bound to the frame, and three of its
      // messages inserted out of the order they were posted, beside one
      // message of another channel
      await startServerWithSchema(channelApp(boundFeed()))
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        { body: 'The press is free after lunch.', author: camille.id, at: '2026-10-21T09:30:00Z' },
        { body: 'Who has the bone folder?', author: camille.id, at: '2026-10-21T09:10:00Z' },
        { body: 'Found it, on the sewing frame.', author: camille.id, at: '2026-10-21T09:20:00Z' },
        {
          body: 'The paper delivery is late.',
          author: camille.id,
          at: '2026-10-21T09:15:00Z',
          channel: 'livraisons',
        },
      ])

      // WHEN: a member opens the channel
      await page.goto('/channels/atelier')
      const frame = page.getByTestId('channel-feed')

      // THEN: one turn per message of this channel, in the order they were
      // posted — the latest last — and the other channel's message is absent
      const bodies = [
        'Who has the bone folder?',
        'Found it, on the sewing frame.',
        'The press is free after lunch.',
      ]
      await expect(frame.getByText('The press is free after lunch.')).toBeVisible()
      expect(await bubbleTexts(frame, bodies)).toEqual(bodies)
      await expect(frame.getByText('The paper delivery is late.')).toHaveCount(0)
      await expect(frame.locator('time')).toHaveCount(3)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-007: should add a message another reader posts without a reload, following it only for a reader already at the end',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, browser, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: twelve messages, more than the frame shows, and two members on
      // the channel — Camille at the end where the frame opens, Yanis scrolled
      // back to the first message
      await startServerWithSchema(channelApp(boundFeed()))
      const { user: yanis } = await createAuthenticatedUser(YANIS)
      await createAuthenticatedUser(CAMILLE)
      await seedMessages(
        executeQuery,
        QUESTIONS.flatMap((question, index) => [
          {
            body: question,
            author: yanis.id,
            at: `2026-10-21T08:${String(index * 2).padStart(2, '0')}:00Z`,
          },
          {
            body: `Answer ${index + 1}: yes, that is done.`,
            author: yanis.id,
            at: `2026-10-21T08:${String(index * 2 + 1).padStart(2, '0')}:00Z`,
          },
        ])
      )
      await page.goto('/channels/atelier')
      const camilleFrame = page.getByTestId('channel-feed')
      await expect.poll(() => distanceFromEnd(camilleFrame)).toBeLessThan(2)

      const yanisDesk = await openSignedInContext(browser, page, YANIS)
      try {
        const yanisPage = await yanisDesk.newPage()
        await yanisPage.goto('/channels/atelier')
        const yanisFrame = yanisPage.getByTestId('channel-feed')
        await expect.poll(() => distanceFromEnd(yanisFrame)).toBeLessThan(2)
        await yanisFrame.evaluate((root) => {
          for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) el.scrollTop = 0
        })
        await expect.poll(() => distanceFromStart(yanisFrame)).toBe(0)

        // WHEN: Yanis posts a message through the records API
        const posted = await yanisDesk.request.post('/api/tables/messages/records', {
          data: { fields: { body: 'The new linen thread has arrived.', channel: 'atelier' } },
        })
        expect(posted.status()).toBe(201)

        // THEN: it reaches Camille's frame without a reload, and her frame,
        // which was at the end, follows it into view
        const arrived = camilleFrame.getByText('The new linen thread has arrived.')
        await expect(arrived).toBeVisible()
        await expect.poll(() => distanceFromEnd(camilleFrame)).toBeLessThan(2)
        expect(await isInFrame(camilleFrame, arrived)).toBe(true)

        // AND: it reaches Yanis's frame too, which keeps his place at the top
        await expect(yanisFrame.getByText('The new linen thread has arrived.')).toHaveCount(1)
        expect(await distanceFromStart(yanisFrame)).toBe(0)
      } finally {
        await yanisDesk.close()
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-008: should separate the messages of two days with a date marker',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: two messages posted on 20 October and two on 21 October
      await startServerWithSchema(channelApp(boundFeed()))
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        { body: 'Glue the spines tonight.', author: camille.id, at: '2026-10-20T10:00:00Z' },
        {
          body: 'Spines glued, pressing overnight.',
          author: camille.id,
          at: '2026-10-20T15:00:00Z',
        },
        { body: 'Out of the press, all flat.', author: camille.id, at: '2026-10-21T10:00:00Z' },
        { body: 'Covers go on this afternoon.', author: camille.id, at: '2026-10-21T14:00:00Z' },
      ])

      // WHEN: the channel opens
      await page.goto('/channels/atelier')
      const frame = page.getByTestId('channel-feed')
      await expect(frame.getByText('Covers go on this afternoon.')).toBeVisible()

      // THEN: a date marker opens each day, and the second one sits between the
      // last message of the 20th and the first of the 21st
      const markers = frame.getByRole('status')
      await expect(markers).toHaveCount(2)
      await expect(markers.nth(0)).toContainText('20')
      await expect(markers.nth(1)).toContainText('21')
      const lastOfFirstDay = await frame
        .getByText('Spines glued, pressing overnight.')
        .boundingBox()
      const secondDay = await markers.nth(1).boundingBox()
      const firstOfSecondDay = await frame.getByText('Out of the press, all flat.').boundingBox()
      expect(secondDay!.y).toBeGreaterThan(lastOfFirstDay!.y)
      expect(secondDay!.y).toBeLessThan(firstOfSecondDay!.y)
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-009: should set the reader's own turns at the end side and group consecutive turns of one author",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Yanis twice, Camille twice, then Yanis again — read by Camille
      await startServerWithSchema(channelApp(boundFeed()))
      const { user: yanis } = await createAuthenticatedUser(YANIS)
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        { body: 'Is the guillotine sharpened?', author: yanis.id, at: '2026-10-21T09:00:00Z' },
        { body: 'The last cut was ragged.', author: yanis.id, at: '2026-10-21T09:01:00Z' },
        { body: 'Sharpened yesterday.', author: camille.id, at: '2026-10-21T09:02:00Z' },
        { body: 'Try it on a scrap first.', author: camille.id, at: '2026-10-21T09:03:00Z' },
        { body: 'Clean cut, thank you.', author: yanis.id, at: '2026-10-21T09:04:00Z' },
      ])

      // WHEN: Camille opens the channel
      await page.goto('/channels/atelier')
      const frame = page.getByTestId('channel-feed')
      await expect(frame.getByText('Clean cut, thank you.')).toBeVisible()

      // THEN: her own turns sit at the end side and Yanis's at the start side
      for (const own of ['Sharpened yesterday.', 'Try it on a scrap first.']) {
        const gaps = await gapsInFrame(frame, frame.getByText(own))
        expect(gaps.end, `${own} sits at the end side`).toBeLessThan(gaps.start)
      }
      for (const theirs of ['Is the guillotine sharpened?', 'Clean cut, thank you.']) {
        const gaps = await gapsInFrame(frame, frame.getByText(theirs))
        expect(gaps.start, `${theirs} sits at the start side`).toBeLessThan(gaps.end)
      }

      // AND: Yanis's name is printed once per run of his turns — twice, not three times
      await expect(frame.getByText('Yanis Benali', { exact: true })).toHaveCount(2)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-010: should leave out the messages the reader may not read, exactly as a records list does',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a channel whose messages are readable only when addressed to
      // the channel, and one message held for the moderators
      await startServerWithSchema(channelApp(boundFeed(), { moderatedAudience: true }))
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        {
          body: 'Workshop opens at nine tomorrow.',
          author: camille.id,
          at: '2026-10-21T08:00:00Z',
        },
        {
          body: 'Draft: price rise announcement, not yet approved.',
          author: camille.id,
          at: '2026-10-21T08:05:00Z',
          audience: 'moderators',
        },
        { body: 'Bring your own apron.', author: camille.id, at: '2026-10-21T08:10:00Z' },
      ])

      // WHEN: a member opens the channel
      await page.goto('/channels/atelier')
      const frame = page.getByTestId('channel-feed')

      // THEN: the readable messages are drawn and the held one is absent from
      // the frame, as it is from the records API the member reads it through
      await expect(frame.getByText('Workshop opens at nine tomorrow.')).toBeVisible()
      await expect(frame.getByText('Bring your own apron.')).toBeVisible()
      await expect(
        frame.getByText('Draft: price rise announcement, not yet approved.')
      ).toHaveCount(0)
      const listed = await page.request.get('/api/tables/messages/records')
      expect(listed.status()).toBe(200)
      expect(JSON.stringify(await listed.json())).not.toContain('price rise announcement')
    }
  )

  // ── The reply summary ──

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-011: should draw under a turn its reply count, the last three repliers and the last reply time',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: Camille's question, answered four times by three colleagues,
      // and a second message nobody answered
      await startServerWithSchema(channelApp(boundFeed({ replies: true })))
      for (const colleague of [YANIS, LEA, INES]) await createAuthenticatedUser(colleague)
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        {
          body: 'Which glue for the linen covers?',
          author: camille.id,
          at: '2026-10-21T09:00:00Z',
        },
        { body: 'Lunch at the bistro at noon.', author: camille.id, at: '2026-10-21T09:30:00Z' },
      ])
      const question = (await executeQuery(
        "SELECT id FROM messages WHERE body = 'Which glue for the linen covers?'"
      )) as { rows: { id: number | string }[] }
      const questionId = String(question.rows[0]!.id)
      const replies: ReadonlyArray<readonly [typeof YANIS, string]> = [
        [YANIS, 'Wheat starch paste, thinned.'],
        [LEA, 'PVA mixed with paste dries faster.'],
        [INES, 'Paste, so it can be undone.'],
        [YANIS, 'Agreed with Inès.'],
      ]
      for (const [member, content] of replies) {
        await signIn(member)
        const posted = await page.request.post(
          `/api/tables/messages/records/${questionId}/comments`,
          { data: { content } }
        )
        expect(posted.status()).toBe(201)
      }
      await signIn(CAMILLE)

      // WHEN: Camille opens the channel
      await page.goto('/channels/atelier')
      const frame = page.getByTestId('channel-feed')

      // THEN: the question carries a summary naming four replies, the pictures
      // of the last three people who replied, and when the last reply came
      const summary = frame.getByRole('button', { name: /4 replies/ })
      await expect(summary).toBeVisible()
      for (const initials of ['YB', 'IG', 'LM']) {
        await expect(summary.getByText(initials, { exact: true })).toBeVisible()
      }
      await expect(summary.locator('time')).toHaveCount(1)

      // AND: the message nobody answered draws no summary
      await expect(frame.getByText('Lunch at the bistro at noon.')).toBeVisible()
      await expect(frame.getByRole('button', { name: /repl/ })).toHaveCount(1)
    }
  )

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-012: should open the message's comment thread in a sheet from its reply summary",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: Camille's question with two replies
      await startServerWithSchema(channelApp(boundFeed({ replies: true })))
      const { user: camille } = await createAuthenticatedUser(CAMILLE)
      await seedMessages(executeQuery, [
        {
          body: 'Which glue for the linen covers?',
          author: camille.id,
          at: '2026-10-21T09:00:00Z',
        },
      ])
      const question = (await executeQuery('SELECT id FROM messages')) as {
        rows: { id: number | string }[]
      }
      await createAuthenticatedUser(YANIS)
      for (const content of ['Wheat starch paste, thinned.', 'It gives you time to adjust.']) {
        const posted = await page.request.post(
          `/api/tables/messages/records/${String(question.rows[0]!.id)}/comments`,
          { data: { content } }
        )
        expect(posted.status()).toBe(201)
      }
      await signIn(CAMILLE)
      await page.goto('/channels/atelier')

      // WHEN: Camille opens the reply summary
      await page
        .getByTestId('channel-feed')
        .getByRole('button', { name: /2 replies/ })
        .click()

      // THEN: a sheet shows the thread, both replies in it, without leaving the channel
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByText('Wheat starch paste, thinned.')).toBeVisible()
      await expect(sheet.getByText('It gives you time to adjust.')).toBeVisible()
      await expect(page).toHaveURL(/\/channels\/atelier$/)
    }
  )

  // ── Link previews ──

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-013: should draw a card for a public link in a message, with the page's title, description and a picture served by the app",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, mockServer }) => {
      // GIVEN: a public article page with its Open Graph tags and cover, and
      // the conversation's bubbles drawing link previews, with the outbound guard on
      const cover = viaPublicHost(mockServer.getFileUrl('journal/atelier-cover.png'))
      await mockServer.seedFile(
        'journal/atelier-reliure.html',
        articleHtml({
          title: 'Inside a bookbinding workshop',
          description: 'How a small atelier sews, glues and presses forty books a week.',
          siteName: 'Le Journal des Métiers',
          image: cover,
        }),
        'text/html; charset=utf-8'
      )
      const article = viaPublicHost(mockServer.getFileUrl('journal/atelier-reliure.html'))
      await startServerWithSchema(
        channelApp(boundFeed({}, { linkPreviews: true })),
        guardedBehindProxy(mockServer)
      )
      await createAuthenticatedUser(CAMILLE)
      const browserHosts: string[] = []
      page.on('request', (request) => browserHosts.push(new URL(request.url()).hostname))

      // WHEN: Camille posts a message holding the article's address
      const id = await postMessage(page, `The write-up about us is out: ${article}`)

      // THEN: once the server has read the page, the message carries a card
      // with the page's title, description and site name
      const frame = page.getByTestId('channel-feed')
      await expect(async () => {
        await page.goto('/channels/atelier')
        await expect(frame.getByText('Inside a bookbinding workshop')).toBeVisible({
          timeout: 2000,
        })
      }).toPass({ timeout: 30_000 })
      await expect(
        frame.getByText('How a small atelier sews, glues and presses forty books a week.')
      ).toBeVisible()
      await expect(frame.getByText('Le Journal des Métiers')).toBeVisible()

      // AND: its picture is served by the app, from the message's own preview
      // route, and has loaded — never from the third party's host
      const picture = frame.locator('img[src*="/link-previews/"]')
      await expect(picture).toHaveCount(1)
      expect(await picture.getAttribute('src')).toMatch(
        new RegExp(`^/api/tables/messages/records/${id}/link-previews/[0-9a-f]{64}$`)
      )
      await expect
        .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0)
      expect(browserHosts).not.toContain(PUBLIC_LOOKING_HOST)
      expect(await hitsOn(mockServer, 'journal/atelier-cover.png')).toBe(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-014: should fetch nothing for a loopback, metadata or redirected-to-private address, and draw no card for it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, mockServer }) => {
      // GIVEN: an internal page on loopback, a page whose public-looking short
      // link redirects to loopback, the cloud metadata address — and, as the
      // control that the background reads ran, one public article
      const internal = articleHtml({
        title: 'Payroll October — internal',
        description: 'Salaries of every employee.',
        siteName: 'Intranet',
        image: mockServer.getFileUrl('internal/badge.png'),
      })
      await mockServer.seedFile('internal/payroll.html', internal, 'text/html; charset=utf-8')
      await mockServer.seedFile(
        'internal/after-redirect.html',
        internal,
        'text/html; charset=utf-8'
      )
      await mockServer.seedResponse('short/payroll', { moved: true }, 302, {
        headers: { Location: mockServer.getFileUrl('internal/after-redirect.html') },
      })
      await mockServer.seedFile(
        'journal/atelier-reliure.html',
        articleHtml({
          title: 'Inside a bookbinding workshop',
          description: 'How a small atelier sews, glues and presses forty books a week.',
          siteName: 'Le Journal des Métiers',
          image: viaPublicHost(mockServer.getFileUrl('journal/atelier-cover.png')),
        }),
        'text/html; charset=utf-8'
      )
      await startServerWithSchema(
        channelApp(boundFeed({}, { linkPreviews: true })),
        guardedBehindProxy(mockServer)
      )
      await createAuthenticatedUser(CAMILLE)

      // WHEN: messages holding each private address are posted, then the public one
      await postMessage(page, `Numbers are here: ${mockServer.getFileUrl('internal/payroll.html')}`)
      await postMessage(page, `Short link: ${viaPublicHost(mockServer.getApiUrl('short/payroll'))}`)
      await postMessage(
        page,
        'Metadata check: http://169.254.169.254/latest/meta-data/iam/security-credentials/'
      )
      await postMessage(
        page,
        `And the article: ${viaPublicHost(mockServer.getFileUrl('journal/atelier-reliure.html'))}`
      )

      // THEN: the public article's card appears — the background reads ran —
      const frame = page.getByTestId('channel-feed')
      await expect(async () => {
        await page.goto('/channels/atelier')
        await expect(frame.getByText('Inside a bookbinding workshop')).toBeVisible({
          timeout: 2000,
        })
      }).toPass({ timeout: 30_000 })

      // AND: the short link's public-looking first hop was reached, so the
      // proxy carried it, but neither loopback page was ever requested: not
      // directly, and not as a redirect hop
      expect(await hitsOn(mockServer, 'short/payroll')).toBeGreaterThanOrEqual(1)
      expect(await hitsOn(mockServer, 'internal/payroll.html')).toBe(0)
      expect(await hitsOn(mockServer, 'internal/after-redirect.html')).toBe(0)
      expect(await hitsOn(mockServer, 'internal/badge.png')).toBe(0)

      // AND: no card is drawn for any of them
      await expect(frame.getByText('Payroll October — internal')).toHaveCount(0)
      await expect(frame.locator('img[src*="/link-previews/"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-015: should read a page once for every message holding its address, each spelling of the address included',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, mockServer }) => {
      // GIVEN: one public article
      await mockServer.seedFile(
        'journal/atelier-reliure.html',
        articleHtml({
          title: 'Inside a bookbinding workshop',
          description: 'How a small atelier sews, glues and presses forty books a week.',
          siteName: 'Le Journal des Métiers',
          image: viaPublicHost(mockServer.getFileUrl('journal/atelier-cover.png')),
        }),
        'text/html; charset=utf-8'
      )
      const article = viaPublicHost(mockServer.getFileUrl('journal/atelier-reliure.html'))
      await startServerWithSchema(
        channelApp(boundFeed({}, { linkPreviews: true })),
        guardedBehindProxy(mockServer)
      )
      await createAuthenticatedUser(CAMILLE)

      // WHEN: three messages share it — the second with an upper-case host,
      // the third pointing at its comments with a fragment
      await postMessage(page, `Read this: ${article}`)
      await postMessage(
        page,
        `Same one: ${article.replace(PUBLIC_LOOKING_HOST, PUBLIC_LOOKING_HOST.toUpperCase())}`
      )
      await postMessage(page, `See the comments: ${article}#comments`)

      // THEN: every message carries the card
      const frame = page.getByTestId('channel-feed')
      await expect(async () => {
        await page.goto('/channels/atelier')
        await expect(frame.getByText('Inside a bookbinding workshop')).toHaveCount(3, {
          timeout: 2000,
        })
      }).toPass({ timeout: 30_000 })

      // AND: the server read the page, and its picture, exactly once
      expect(await hitsOn(mockServer, 'journal/atelier-reliure.html')).toBe(1)
      expect(await hitsOn(mockServer, 'journal/atelier-cover.png')).toBe(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-REGRESSION: a reader opens a long support thread on its latest reply, and a transcript from its first line',
    { tag: ['@regression', '@domain:design-system'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      mockServer,
    }) => {
      const authors = { camille: '', yanis: '' }

      await test.step('Setup: the twelve-turn thread with the default scroll position', async () => {
        await startServerWithSchema(buildApp([scroller()]))
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-001: a fixed-height log of additions', async () => {
        await expect(page.getByRole('log')).toHaveAttribute('aria-relevant', 'additions')
        expect((await page.getByTestId('thread-frame').boundingBox())?.height).toBeCloseTo(320, 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-002: it opens on the latest reply', async () => {
        const frame = page.getByTestId('thread-frame')
        await expect.poll(() => distanceFromEnd(frame)).toBeLessThan(2)
        expect(await isInFrame(frame, page.getByText('Answer 6: yes, that is done.'))).toBe(true)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-003: a transcript opens at its first line', async () => {
        await startServerWithSchema(buildApp([scroller({ defaultScrollPosition: 'start' })]))
        await page.goto('/kit')
        await expect.poll(() => distanceFromStart(page.getByTestId('thread-frame'))).toBe(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-004: a child that is not a turn or a note is refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'message-scroller',
              height: '320px',
              children: [{ type: 'text', element: 'p', content: 'Type your reply below' }],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('marker')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-005: a frame with no height is refused', async () => {
        const result = await validateConfig(
          buildApp([
            {
              type: 'message-scroller',
              children: [{ type: 'marker', content: 'Today', variant: 'separator' }],
            },
          ])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('height')
      })

      // A reboot: the frame bound to the #atelier channel, whose messages are
      // readable only when addressed to the channel. -006 and -010 share it.
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-006: a bound channel draws one turn per message, oldest first', async () => {
        await startServerWithSchema(channelApp(boundFeed(), { moderatedAudience: true }), {
          freshDatabase: true,
        })
        const { user: camille } = await createAuthenticatedUser(CAMILLE)
        authors.camille = camille.id
        await seedMessages(executeQuery, [
          {
            body: 'The press is free after lunch.',
            author: camille.id,
            at: '2026-10-21T09:30:00Z',
          },
          { body: 'Who has the bone folder?', author: camille.id, at: '2026-10-21T09:10:00Z' },
          {
            body: 'Draft: price rise announcement, not yet approved.',
            author: camille.id,
            at: '2026-10-21T09:15:00Z',
            audience: 'moderators',
          },
          {
            body: 'The paper delivery is late.',
            author: camille.id,
            at: '2026-10-21T09:16:00Z',
            channel: 'livraisons',
          },
          {
            body: 'Found it, on the sewing frame.',
            author: camille.id,
            at: '2026-10-21T09:20:00Z',
          },
        ])
        await page.goto('/channels/atelier')
        const frame = page.getByTestId('channel-feed')
        const bodies = [
          'Who has the bone folder?',
          'Found it, on the sewing frame.',
          'The press is free after lunch.',
        ]
        await expect(frame.getByText('The press is free after lunch.')).toBeVisible()
        expect(await bubbleTexts(frame, bodies)).toEqual(bodies)
        await expect(frame.getByText('The paper delivery is late.')).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-010: a message the reader may not read is left out', async () => {
        const frame = page.getByTestId('channel-feed')
        await expect(frame.getByText('Who has the bone folder?')).toBeVisible()
        await expect(
          frame.getByText('Draft: price rise announcement, not yet approved.')
        ).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-008: a new day opens with a date marker', async () => {
        await seedMessages(executeQuery, [
          {
            body: 'Covers go on this afternoon.',
            author: authors.camille,
            at: '2026-10-22T14:00:00Z',
          },
        ])
        await page.goto('/channels/atelier')
        const frame = page.getByTestId('channel-feed')
        await expect(frame.getByText('Covers go on this afternoon.')).toBeVisible()
        const markers = frame.getByRole('status')
        await expect(markers).toHaveCount(2)
        await expect(markers.nth(1)).toContainText('22')
        const lastOfFirstDay = await frame.getByText('The press is free after lunch.').boundingBox()
        const secondDay = await markers.nth(1).boundingBox()
        expect(secondDay!.y).toBeGreaterThan(lastOfFirstDay!.y)
      })

      await test.step("APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-009: the reader's own turns sit at the end side, one author's run named once", async () => {
        const { user: yanis } = await createAuthenticatedUser(YANIS)
        authors.yanis = yanis.id
        await seedMessages(executeQuery, [
          { body: 'Clean cut, thank you.', author: yanis.id, at: '2026-10-22T15:00:00Z' },
        ])
        await page.goto('/channels/atelier')
        const frame = page.getByTestId('channel-feed')
        await expect(frame.getByText('Clean cut, thank you.')).toBeVisible()
        const own = await gapsInFrame(frame, frame.getByText('Clean cut, thank you.'))
        expect(own.end).toBeLessThan(own.start)
        const theirs = await gapsInFrame(frame, frame.getByText('Covers go on this afternoon.'))
        expect(theirs.start).toBeLessThan(theirs.end)
        await expect(frame.getByText('Camille Martin', { exact: true })).toHaveCount(2)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-007: a message another reader posts arrives without a reload', async () => {
        const frame = page.getByTestId('channel-feed')
        const camilleDesk = await openSignedInContext(browser, page, CAMILLE)
        try {
          const posted = await camilleDesk.request.post('/api/tables/messages/records', {
            data: {
              fields: {
                body: 'The new linen thread has arrived.',
                channel: 'atelier',
                audience: 'channel',
              },
            },
          })
          expect(posted.status()).toBe(201)
          await expect(frame.getByText('The new linen thread has arrived.')).toBeVisible()
          await expect.poll(() => distanceFromEnd(frame)).toBeLessThan(2)
        } finally {
          await camilleDesk.close()
        }
      })

      // A reboot: the same channel with reply summaries and link previews, the
      // outbound guard ON and the public-looking pages reached through the mock
      // server as a proxy. -011 to -015 share it.
      await test.step("APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-013: a public link's card, its picture served by the app", async () => {
        await mockServer.seedFile(
          'journal/atelier-reliure.html',
          articleHtml({
            title: 'Inside a bookbinding workshop',
            description: 'How a small atelier sews, glues and presses forty books a week.',
            siteName: 'Le Journal des Métiers',
            image: viaPublicHost(mockServer.getFileUrl('journal/atelier-cover.png')),
          }),
          'text/html; charset=utf-8'
        )
        await mockServer.seedResponse('short/payroll', { moved: true }, 302, {
          headers: { Location: mockServer.getFileUrl('internal/after-redirect.html') },
        })
        await startServerWithSchema(
          channelApp(boundFeed({ replies: true }, { linkPreviews: true })),
          { ...guardedBehindProxy(mockServer), freshDatabase: true }
        )
        await createAuthenticatedUser(CAMILLE)
        const article = viaPublicHost(mockServer.getFileUrl('journal/atelier-reliure.html'))
        const id = await postMessage(page, `The write-up about us is out: ${article}`)
        const frame = page.getByTestId('channel-feed')
        await expect(async () => {
          await page.goto('/channels/atelier')
          await expect(frame.getByText('Inside a bookbinding workshop')).toBeVisible({
            timeout: 2000,
          })
        }).toPass({ timeout: 30_000 })
        await expect(frame.getByText('Le Journal des Métiers')).toBeVisible()
        const picture = frame.locator('img[src*="/link-previews/"]')
        expect(await picture.getAttribute('src')).toMatch(
          new RegExp(`^/api/tables/messages/records/${id}/link-previews/[0-9a-f]{64}$`)
        )
        await expect
          .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(0)
        expect(await hitsOn(mockServer, 'journal/atelier-cover.png')).toBe(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-014: a loopback, metadata or redirected-to-private address is never fetched', async () => {
        await postMessage(
          page,
          `Numbers are here: ${mockServer.getFileUrl('internal/payroll.html')}`
        )
        await postMessage(
          page,
          `Short link: ${viaPublicHost(mockServer.getApiUrl('short/payroll'))}`
        )
        await postMessage(page, 'Metadata check: http://169.254.169.254/latest/meta-data/')
        await expect.poll(() => hitsOn(mockServer, 'short/payroll')).toBeGreaterThanOrEqual(1)
        expect(await hitsOn(mockServer, 'internal/payroll.html')).toBe(0)
        expect(await hitsOn(mockServer, 'internal/after-redirect.html')).toBe(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-015: one page is read once, whatever the spelling of its address', async () => {
        const article = viaPublicHost(mockServer.getFileUrl('journal/atelier-reliure.html'))
        await postMessage(
          page,
          `Same one: ${article.replace(PUBLIC_LOOKING_HOST, PUBLIC_LOOKING_HOST.toUpperCase())}`
        )
        await postMessage(page, `See the comments: ${article}#comments`)
        const frame = page.getByTestId('channel-feed')
        await expect(async () => {
          await page.goto('/channels/atelier')
          await expect(frame.getByText('Inside a bookbinding workshop')).toHaveCount(3, {
            timeout: 2000,
          })
        }).toPass({ timeout: 30_000 })
        expect(await hitsOn(mockServer, 'journal/atelier-reliure.html')).toBe(1)
        expect(await hitsOn(mockServer, 'journal/atelier-cover.png')).toBe(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-011: a turn draws its reply count, last repliers and last reply time', async () => {
        const first = (await executeQuery('SELECT id FROM messages ORDER BY id LIMIT 1')) as {
          rows: { id: number | string }[]
        }
        const firstId = String(first.rows[0]!.id)
        await createAuthenticatedUser(YANIS)
        for (const content of ['Lovely piece.', 'They got the press right.']) {
          const replied = await page.request.post(
            `/api/tables/messages/records/${firstId}/comments`,
            { data: { content } }
          )
          expect(replied.status()).toBe(201)
        }
        await signIn(CAMILLE)
        await page.goto('/channels/atelier')
        const summary = page.getByTestId('channel-feed').getByRole('button', { name: /2 replies/ })
        await expect(summary).toBeVisible()
        await expect(summary.getByText('YB', { exact: true })).toBeVisible()
        await expect(summary.locator('time')).toHaveCount(1)
        await expect(
          page.getByTestId('channel-feed').getByRole('button', { name: /repl/ })
        ).toHaveCount(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MESSAGE-SCROLLER-012: the summary opens the thread in a sheet', async () => {
        await page
          .getByTestId('channel-feed')
          .getByRole('button', { name: /2 replies/ })
          .click()
        const sheet = page.getByRole('dialog')
        await expect(sheet).toBeVisible()
        await expect(sheet.getByText('They got the press right.')).toBeVisible()
        await expect(page).toHaveURL(/\/channels\/atelier$/)
      })
    }
  )
})
