/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a list row's layout: `listDisplay.itemLayout`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-list/item-layout.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-LIST-ITEM-LAYOUT
 *
 * Both tests read the list in a 320px side panel, the narrow column the
 * `stacked` layout exists for, and judge the layout by where the title and the
 * metadata land relative to each other.
 */

/** How many lines an element's text is laid out on, read from its line boxes. */
const lineCount = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const tops = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 0)
      .map((rect) => Math.round(rect.top))
    return new Set(tops).size
  })

/** Whether an element's content is wider than its box, that is, cut. */
const isCut = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element.scrollWidth > element.clientWidth)

/** The error colour role an author's `text-error` paints. */
const ERROR_INK = ['--color-error'] as const

const SUBJECT = 'Payroll export drops the employees hired after the fifteenth of the month'

const ticketsApp = (itemLayout?: 'inline' | 'stacked') =>
  ({
    name: 'list-item-layout',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'tickets',
        fields: [
          { name: 'subject', type: 'single-line-text' as const },
          { name: 'priority', type: 'single-line-text' as const },
          { name: 'opened', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Desk', description: 'Urgent tickets' },
        components: [
          {
            type: 'container' as const,
            props: { className: 'w-80', 'data-testid': 'side-panel' },
            children: [
              {
                type: 'list' as const,
                dataSource: { table: 'tickets' },
                listDisplay: {
                  ...(itemLayout === undefined ? {} : { itemLayout }),
                  itemTemplate: {
                    title: '$record.subject',
                    badge: '$record.priority',
                    metadata: [{ field: 'opened' }],
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  }) as const

const seedAndOpen = async (
  page: Page,
  createAuthenticatedAdmin: (input: { email: string; password: string }) => Promise<unknown>,
  executeQuery: (query: string | string[]) => Promise<unknown>
) => {
  await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
  await executeQuery([
    `INSERT INTO tickets (subject, priority, opened) VALUES ('${SUBJECT}', 'Urgent', '2 hours ago')`,
  ])
  await page.goto('/')
  const row = page.getByTestId('side-panel').getByRole('listitem').filter({ hasText: 'Payroll' })
  await expect(row).toBeVisible()
  return row
}

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const LIST_BORDER = ['--color-border', '--border'] as const
const LIST_MUTED = ['--color-muted', '--muted'] as const

/**
 * APP-LIST-ITEM-LAYOUT-004 … -006 — a support team's inbox: each row names
 * the requester (avatar, name, company), the channel as a badge and when it
 * arrived as metadata. A second page lists the archived threads, of which
 * there are none.
 */
const inboxApp = {
  name: 'list-item-anatomy',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'threads',
      fields: [
        { name: 'requester', type: 'single-line-text' as const },
        { name: 'company', type: 'single-line-text' as const },
        { name: 'avatar', type: 'single-line-text' as const },
        { name: 'channel', type: 'single-line-text' as const },
        { name: 'received', type: 'single-line-text' as const },
        { name: 'archived', type: 'checkbox' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-US', title: 'Inbox', description: 'Open threads' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'inbox' },
          dataSource: {
            table: 'threads',
            sort: [{ field: 'requester', direction: 'asc' as const }],
          },
          listDisplay: {
            itemTemplate: {
              title: '$record.requester',
              subtitle: '$record.company',
              image: '$record.avatar',
              badge: '$record.channel',
              metadata: [{ field: 'received' }],
            },
          },
        },
      ],
    },
    {
      name: 'archive',
      path: '/archive',
      meta: { lang: 'en-US', title: 'Archive', description: 'Archived threads' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'archive' },
          dataSource: {
            table: 'threads',
            filter: [{ field: 'archived', operator: 'eq' as const, value: true }],
          },
          listDisplay: {
            emptyMessage: 'No archived thread yet. Archive one from the inbox.',
            itemTemplate: { title: '$record.requester' },
          },
        },
      ],
    },
  ],
} as const

const INBOX_ROWS = [
  "INSERT INTO threads (requester, company, avatar, channel, received, archived) VALUES ('Aïcha Benali', 'Boulangerie Benali', '/avatars/aicha.png', 'Email', '9 min ago', false)",
  "INSERT INTO threads (requester, company, avatar, channel, received, archived) VALUES ('Marc Dubois', 'Garage Dubois', '/avatars/marc.png', 'Phone', '1 h ago', false)",
  "INSERT INTO threads (requester, company, avatar, channel, received, archived) VALUES ('Sofia Rossi', 'Studio Rossi', '/avatars/sofia.png', 'Chat', 'Yesterday', false)",
]

/**
 * APP-LIST-ITEM-LAYOUT-007 … -011 — a team's meeting notes read as a feed
 * (DEC-1528): each row draws its note's body whole under its title. The
 * `private_notes` field is read by admins only, which is what -010 reads.
 */
const meetingFeedApp = {
  name: 'meeting-feed',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'meeting_notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'notes', type: 'rich-text' as const },
        { id: 3, name: 'transcript', type: 'long-text' as const },
        { id: 4, name: 'private_notes', type: 'rich-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'private_notes', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'meetings-feed',
      path: '/meetings/feed',
      meta: { lang: 'en-GB', title: 'Meeting feed', description: 'Every meeting with its notes' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'feed' },
          dataSource: {
            table: 'meeting_notes',
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          listDisplay: { itemTemplate: { title: '$record.title', body: '$record.notes' } },
        },
      ],
    },
    {
      name: 'meetings-transcripts',
      path: '/meetings/transcripts',
      meta: { lang: 'en-GB', title: 'Transcripts', description: 'Every meeting transcript' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'transcripts' },
          dataSource: { table: 'meeting_notes' },
          listDisplay: { itemTemplate: { title: '$record.title', body: '$record.transcript' } },
        },
      ],
    },
    {
      name: 'meetings-private',
      path: '/meetings/private',
      meta: { lang: 'en-GB', title: 'Private notes', description: 'Notes kept for the leads' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'private' },
          dataSource: { table: 'meeting_notes' },
          listDisplay: {
            itemTemplate: { title: '$record.title', body: '$record.private_notes' },
          },
        },
      ],
    },
    {
      name: 'meetings-paged',
      path: '/meetings/paged',
      meta: { lang: 'en-GB', title: 'Meeting pages', description: 'The notes, two at a time' },
      // The feed as a reusable component, placed by reference
      components: [{ $ref: 'paged-feed' }],
    },
  ],
  components: [
    {
      name: 'paged-feed',
      type: 'list' as const,
      props: { 'data-testid': 'paged' },
      dataSource: {
        table: 'meeting_notes',
        sort: [{ field: 'title', direction: 'asc' as const }],
        limit: 2,
      },
      listDisplay: {
        itemTemplate: { title: '$record.title', body: '$record.notes' },
        loadMore: 'button',
      },
    },
  ],
}

/** A note long enough that any clamp or truncation would cut its last sentence. */
const RETRO_NOTES = `<p><strong>Decisions</strong></p><ul><li>Ship the invoice export on Thursday</li><li>Move the stand-up to 9:30</li></ul><p>${'We walked through every open ticket of the sprint and agreed who follows each one up. '.repeat(14)}Last point: Nadia books the room for the next retro.</p>`

const MEETING_ROWS = [
  `INSERT INTO meeting_notes (id, title, notes, transcript, private_notes) VALUES (1, 'Sprint retro', '${RETRO_NOTES}', 'Nadia: we start at 9:30\nLeo: agreed\nNadia: next retro on Friday', '<p>Leo asked for a raise.</p>')`,
  "INSERT INTO meeting_notes (id, title, notes, transcript, private_notes) VALUES (2, 'Budget review', NULL, NULL, NULL)",
  `INSERT INTO meeting_notes (id, title, notes) VALUES (3, 'Vendor call', '<p><strong>Agreed</strong> on the renewal.</p><img src="x" onerror="window.__feedPwned = 1"><script>window.__feedPwned = 2</script><p><a href="javascript:window.__feedPwned = 3">open</a></p>')`,
]

/** An offsite note past the per-row bound (16,384 characters), whose last sentence a cut drops. */
const OFFSITE_NOTES = `<p>${'Day one covers the roadmap, the hiring plan and the budget for the coming year. '.repeat(250)}Final sentence: the offsite closes with a dinner by the lake.</p>`

/** A planning note whose own headings start at h1. */
const PLANNING_NOTES =
  '<h1>Agenda</h1><p>Roadmap first, then the hiring plan.</p><h2>Topics</h2><p>Two new roles.</p><h4>Notes</h4><p>Leo takes the minutes.</p>'

const MORE_MEETING_ROWS = [
  `INSERT INTO meeting_notes (id, title, notes) VALUES (4, 'Quarterly offsite', '${OFFSITE_NOTES}')`,
  `INSERT INTO meeting_notes (id, title, notes) VALUES (5, 'Planning', '${PLANNING_NOTES}')`,
]

/** The body each row of a list draws, by the row's title. */
const bodyOf = (list: Locator, title: string): Locator =>
  list.locator('[data-list-item]').filter({ hasText: title }).locator('[data-list-body]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-LIST-ITEM-LAYOUT: list row layout', () => {
  test(
    'APP-LIST-ITEM-LAYOUT-001: a stacked row gives the title the full width, wrapped and uncut, with the metadata on the line below',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a stacked list of urgent tickets in a 320px side panel
      await startServerWithSchema(ticketsApp('stacked'))

      // WHEN: a ticket with a long subject is listed
      const row = await seedAndOpen(page, createAuthenticatedAdmin, executeQuery)
      const title = row.getByText(SUBJECT, { exact: true })
      const meta = row.getByText('2 hours ago', { exact: true })

      // THEN: the title wraps rather than truncates — every word of it is shown
      expect(await isCut(title)).toBe(false)
      expect(await lineCount(title)).toBeGreaterThan(1)
      const titleBox = await title.boundingBox()

      // AND: the metadata starts below the title, not beside it
      const metaBox = await meta.boundingBox()
      expect(metaBox?.y ?? 0).toBeGreaterThanOrEqual(
        (titleBox?.y ?? 0) + (titleBox?.height ?? 0) - 1
      )
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-002: an inline row, the default, keeps title and metadata on one line and truncates the title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same list with no itemLayout declared
      await startServerWithSchema(ticketsApp())

      // WHEN: the same long ticket is listed
      const row = await seedAndOpen(page, createAuthenticatedAdmin, executeQuery)
      const title = row.getByText(SUBJECT, { exact: true })
      const meta = row.getByText('2 hours ago', { exact: true })

      // THEN: the title is cut, on a single line
      expect(await lineCount(title)).toBe(1)
      expect(await isCut(title)).toBe(true)

      // AND: the metadata sits on the title's line, to its right
      const titleBox = await title.boundingBox()
      const metaBox = await meta.boundingBox()
      expect(metaBox?.x ?? 0).toBeGreaterThan(titleBox?.x ?? 0)
      expect(Math.abs((metaBox?.y ?? 0) - (titleBox?.y ?? 0))).toBeLessThan(titleBox?.height ?? 0)
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-003: a metadata entry carries classes of its own, and the other entries of the row keep the meta look',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the late pieces of a content calendar, each row naming when it
      // was due in the error ink and its channel in the ordinary meta ink
      await startServerWithSchema({
        name: 'list-metadata-entry-classes',
        design: { colors: { error: 'oklch(0.53 0.17 25)' } },
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'pieces',
            fields: [
              { name: 'headline', type: 'single-line-text' as const },
              { name: 'due_label', type: 'single-line-text' as const },
              { name: 'channel', type: 'single-line-text' as const },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Late pieces', description: 'What is overdue' },
            components: [
              {
                type: 'list' as const,
                dataSource: { table: 'pieces' },
                listDisplay: {
                  itemTemplate: {
                    title: '$record.headline',
                    metadata: [
                      { field: 'due_label', className: 'font-medium text-error' },
                      { field: 'channel' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO pieces (headline, due_label, channel) VALUES ('Autumn pricing note', 'Due 6 Oct', 'Newsletter')",
      ])

      // WHEN: the list loads
      await page.goto('/')
      const row = page.getByRole('listitem').filter({ hasText: 'Autumn pricing note' })
      await expect(row).toBeVisible()

      // THEN: the due date carries the author's own classes (the className
      // passthrough is the customisation contract) and paints the error role
      const due = row.getByText('Due 6 Oct', { exact: true })
      await expect(due).toHaveClass(/\bfont-medium\b/)
      await expectTokenBound(due, 'color', ERROR_INK)

      // AND: the channel beside it is not
      await expectTokenNotBound(row.getByText('Newsletter', { exact: true }), 'color', ERROR_INK)
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-004: should draw a list as shadcn/ui's Item group, beside the names its rows already had",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the support inbox with three open threads
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'lead@support.example', password: 'LeadPass123!' })
      await executeQuery(INBOX_ROWS)

      // WHEN: the team lead opens the inbox
      await page.goto('/inbox')
      const inbox = page.getByTestId('inbox')
      await expect(inbox.locator('[data-list-item]')).toHaveCount(3)

      // THEN: the rows sit in one item group, each row an item
      const group = inbox.locator('[data-slot="item-group"]')
      await expect(group).toHaveCount(1)
      await expect(group.locator('[data-slot="item"][data-list-item]')).toHaveCount(3)

      // AND: a row's image is its media, its name and company its content
      const row = group.locator('[data-slot="item"]').filter({ hasText: 'Marc Dubois' })
      await expect(row.locator('[data-slot="item-media"] img')).toHaveAttribute(
        'src',
        '/avatars/marc.png'
      )
      const content = row.locator('[data-slot="item-content"]')
      await expect(content.locator('[data-slot="item-title"][data-list-title]')).toHaveText(
        'Marc Dubois'
      )
      await expect(
        content.locator('[data-slot="item-description"][data-list-subtitle]')
      ).toHaveText('Garage Dubois')

      // AND: the channel badge and the arrival time are the row's actions
      const actions = row.locator('[data-slot="item-actions"]')
      await expect(actions.locator('[data-slot="badge"][data-list-badge]')).toHaveText('Phone')
      await expect(actions.locator('[data-list-meta="received"]')).toHaveText('1 h ago')

      // AND: a separator sits between two rows only — two for three rows
      await expect(group.locator('[data-slot="item-separator"]')).toHaveCount(2)
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-005: should edge the list's shell with the border colour and paint a hovered row the muted surface",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the support inbox with three open threads
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'lead@support.example', password: 'LeadPass123!' })
      await executeQuery(INBOX_ROWS)

      // WHEN: the team lead opens the inbox
      await page.goto('/inbox')
      const group = page.getByTestId('inbox').locator('[data-slot="item-group"]')
      await expect(group.locator('[data-slot="item"]')).toHaveCount(3)

      // THEN: the shell is outlined in the border colour
      await expectTokenBound(group, 'border-top-color', LIST_BORDER)

      // AND: a row the pointer rests on is painted the muted surface, and a
      // row it does not rest on is not
      const marc = group.locator('[data-slot="item"]').filter({ hasText: 'Marc Dubois' })
      const sofia = group.locator('[data-slot="item"]').filter({ hasText: 'Sofia Rossi' })
      await marc.hover()
      await expectTokenBound(marc, 'background-color', LIST_MUTED)
      await expectTokenNotBound(sofia, 'background-color', LIST_MUTED)
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-006: should draw an empty list's message as shadcn/ui's Empty, keeping its empty marker",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the archive list, and three threads none of which is archived
      await startServerWithSchema(inboxApp)
      await createAuthenticatedAdmin({ email: 'lead@support.example', password: 'LeadPass123!' })
      await executeQuery(INBOX_ROWS)

      // WHEN: the team lead opens the archive
      await page.goto('/archive')
      const archive = page.getByTestId('archive')

      // THEN: no row is drawn, and the message is an Empty whose title is the
      // author's message
      await expect(archive.locator('[data-list-item]')).toHaveCount(0)
      const empty = archive.locator('[data-slot="empty"]')
      await expect(empty).toHaveAttribute('data-list-empty', 'true')
      await expect(empty.locator('[data-slot="empty-title"]')).toHaveText(
        'No archived thread yet. Archive one from the inbox.'
      )
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-007: a list with a body draws each row's rich-text body whole under its title, formatting kept, and a row with an empty body draws none",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the meeting notes, the retro with a long note, the budget review with none
      await startServerWithSchema(meetingFeedApp)
      await executeQuery(MEETING_ROWS)
      await createAuthenticatedMember({ email: 'nadia@team.example' })

      // WHEN: Nadia opens the meeting feed
      await page.goto('/meetings/feed')
      const feed = page.getByTestId('feed')
      await expect(feed.locator('[data-list-item]')).toHaveCount(3)

      // THEN: the retro's row draws its note with its bold heading and its list
      const retro = bodyOf(feed, 'Sprint retro')
      await expect(retro.locator('strong')).toHaveText('Decisions')
      await expect(retro.locator('li')).toHaveText([
        'Ship the invoice export on Thursday',
        'Move the stand-up to 9:30',
      ])

      // AND: the note is whole: its last sentence is drawn and nothing is clipped
      await expect(retro).toContainText('Last point: Nadia books the room for the next retro.')
      const clipped = await retro.evaluate(
        (element) => element.scrollHeight > element.clientHeight + 1
      )
      expect(clipped).toBe(false)

      // AND: the body sits under the row's title
      const row = feed.locator('[data-list-item]').filter({ hasText: 'Sprint retro' })
      const titleBox = await row.locator('[data-list-title]').boundingBox()
      const bodyBox = await retro.boundingBox()
      expect(bodyBox?.y ?? -Infinity).toBeGreaterThan(titleBox?.y ?? Infinity)

      // AND: the budget review, with no note, draws no body
      await expect(bodyOf(feed, 'Budget review')).toHaveCount(0)
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-008: a long-text body keeps its line breaks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the retro's transcript, written on three lines
      await startServerWithSchema(meetingFeedApp)
      await executeQuery(MEETING_ROWS)
      await createAuthenticatedMember({ email: 'nadia@team.example' })

      // WHEN: Nadia opens the transcripts
      await page.goto('/meetings/transcripts')
      const body = bodyOf(page.getByTestId('transcripts'), 'Sprint retro')

      // THEN: the transcript is drawn on its three lines
      await expect(body).toBeVisible()
      expect((await body.innerText()).trim().split('\n')).toEqual([
        'Nadia: we start at 9:30',
        'Leo: agreed',
        'Nadia: next retro on Friday',
      ])
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-009: a rich-text body is sanitised: its formatting is kept, and no script, event attribute or javascript link survives',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the vendor call, whose note carries a script, an onerror and a javascript link
      await startServerWithSchema(meetingFeedApp)
      await executeQuery(MEETING_ROWS)
      await createAuthenticatedMember({ email: 'nadia@team.example' })

      // WHEN: Nadia opens the meeting feed
      await page.goto('/meetings/feed')
      const vendor = bodyOf(page.getByTestId('feed'), 'Vendor call')

      // THEN (control): the note is drawn with its formatting
      await expect(vendor.locator('strong')).toHaveText('Agreed')
      await expect(vendor).toContainText('on the renewal.')

      // AND: nothing in it ran or survived
      expect(await page.evaluate(() => (window as { __feedPwned?: number }).__feedPwned)).toBe(
        undefined
      )
      await expect(vendor.locator('script')).toHaveCount(0)
      await expect(vendor.locator('[onerror]')).toHaveCount(0)
      const hrefs = await vendor
        .locator('a')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
      expect(hrefs.some((href) => href.toLowerCase().startsWith('javascript:'))).toBe(false)
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-010: a body field the reader may not read is drawn for no row, and her page carries none of its values, while the rest of each row is drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the private notes, which only admins read
      await startServerWithSchema(meetingFeedApp)
      await executeQuery(MEETING_ROWS)

      // WHEN (control): Ines, an admin, opens the private notes
      await createAuthenticatedAdmin({ email: 'ines@team.example' })
      await page.goto('/meetings/private')

      // THEN: she reads the retro's private note
      await expect(bodyOf(page.getByTestId('private'), 'Sprint retro')).toHaveText(
        'Leo asked for a raise.'
      )

      // WHEN: Leo, a member, opens the same page
      await page.context().clearCookies()
      await createAuthenticatedMember({ email: 'leo@team.example' })
      await page.goto('/meetings/private')
      const list = page.getByTestId('private')
      await expect(
        list.locator('[data-list-item]').filter({ hasText: 'Sprint retro' })
      ).toBeVisible()

      // THEN: no row draws a body, and the note is nowhere in his page
      await expect(list.locator('[data-list-body]')).toHaveCount(0)
      expect(await page.content()).not.toContain('Leo asked for a raise')
      expect(await page.content()).not.toContain('private_notes')
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-011: a list whose body reads a field its table does not declare is refused when the config is read, naming the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the feed's body names a summary field the meeting notes do not declare
      const broken = {
        ...meetingFeedApp,
        pages: [
          {
            name: 'feed-broken',
            path: '/meetings/feed',
            meta: { lang: 'en-GB', title: 'Meeting feed', description: 'Every meeting' },
            components: [
              {
                type: 'list' as const,
                dataSource: { table: 'meeting_notes' },
                listDisplay: {
                  itemTemplate: { title: '$record.title', body: '$record.summary' },
                },
              },
            ],
          },
        ],
      }

      // THEN: the configuration is refused, naming the page, the field and the table
      await expect(startServerWithSchema(broken)).rejects.toThrow(
        `Page "feed-broken": a list's body reads "summary", which table "meeting_notes" does not declare`
      )

      // AND (control): the feed as declared boots
      await startServerWithSchema(meetingFeedApp)
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-012: a body longer than the per-row bound is drawn as its first words and marked cut, while the records API serves it whole and a body under the bound stays whole',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the retro's note, under the bound, and the offsite's, over it
      await startServerWithSchema(meetingFeedApp)
      await executeQuery([...MEETING_ROWS, ...MORE_MEETING_ROWS])
      await createAuthenticatedMember({ email: 'nadia@team.example' })

      // WHEN: Nadia opens the meeting feed
      await page.goto('/meetings/feed')
      const feed = page.getByTestId('feed')
      await expect(feed.locator('[data-list-item]')).toHaveCount(5)

      // THEN (control): the retro's note is drawn whole and not marked cut
      const retro = bodyOf(feed, 'Sprint retro')
      await expect(retro).toContainText('Last point: Nadia books the room for the next retro.')
      await expect(retro).not.toHaveAttribute('data-list-body-truncated', 'true')

      // AND: the offsite's note is drawn as text, cut before its end and marked cut
      const offsite = bodyOf(feed, 'Quarterly offsite')
      await expect(offsite).toHaveAttribute('data-list-body-truncated', 'true')
      await expect(offsite).toContainText('Day one covers the roadmap')
      await expect(offsite).not.toContainText('Final sentence')
      const drawn = (await offsite.innerText()).trim()
      expect(drawn.endsWith('…')).toBe(true)
      expect(drawn.length).toBeLessThanOrEqual(1001)
      await expect(offsite.locator('p')).toHaveCount(0)

      // AND: the records API serves the offsite's note whole
      const response = await page.request.get('/api/tables/meeting_notes/records/4')
      expect(response.status()).toBe(200)
      const record = (await response.json()) as { fields: Record<string, unknown> }
      expect(String(record.fields['notes'])).toContain(
        'Final sentence: the offsite closes with a dinner by the lake.'
      )
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-013: the first page's bodies are in the page the server sends, and the list does not fetch its first page again on load",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the meeting notes
      await startServerWithSchema(meetingFeedApp)
      await executeQuery(MEETING_ROWS)
      await createAuthenticatedMember({ email: 'nadia@team.example' })
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/meeting_notes/records')) reads.push(request.url())
      })

      // WHEN: Nadia opens the meeting feed
      const response = await page.goto('/meetings/feed')
      const sent = (await response?.text()) ?? ''

      // THEN: the retro's note is in the page as the server sent it
      expect(sent).toContain('Last point: Nadia books the room for the next retro.')

      // AND (control): the list mounts and draws it
      const retro = bodyOf(page.getByTestId('feed'), 'Sprint retro')
      await expect(retro).toContainText('Last point: Nadia books the room for the next retro.')
      await waitForIslandReady(page)
      // Two frames after the mount, so a read started by it has been sent
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )

      // AND: the list did not read its first page again
      expect(reads).toEqual([])
    }
  )

  test(
    "APP-LIST-ITEM-LAYOUT-014: a heading inside a body is drawn two levels lower, so it never outranks the page's headings",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the planning note, whose headings are an h1, an h2 and an h4
      await startServerWithSchema(meetingFeedApp)
      await executeQuery([...MEETING_ROWS, ...MORE_MEETING_ROWS])
      await createAuthenticatedMember({ email: 'nadia@team.example' })

      // WHEN: Nadia opens the meeting feed
      await page.goto('/meetings/feed')
      const planning = bodyOf(page.getByTestId('feed'), 'Planning')

      // THEN (control): the note is drawn with its text
      await expect(planning).toContainText('Roadmap first, then the hiring plan.')

      // AND: its headings are drawn as h3, h4 and h6, in their order
      const levels = await planning
        .locator('h1, h2, h3, h4, h5, h6')
        .evaluateAll((headings) => headings.map((h) => [h.tagName, h.textContent]))
      expect(levels).toEqual([
        ['H3', 'Agenda'],
        ['H4', 'Topics'],
        ['H6', 'Notes'],
      ])
    }
  )

  test(
    'APP-LIST-ITEM-LAYOUT-REGRESSION: a side-panel list stacks long titles above their metadata, and an undeclared list stays inline',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-LIST-ITEM-LAYOUT-001: a stacked row gives the title the full width, wrapped and uncut, with the metadata on the line below', async () => {
        // GIVEN: a stacked list of urgent tickets in a 320px side panel
        await startServerWithSchema(ticketsApp('stacked'))

        // WHEN: a ticket with a long subject is listed
        const row = await seedAndOpen(page, createAuthenticatedAdmin, executeQuery)
        const title = row.getByText(SUBJECT, { exact: true })
        const meta = row.getByText('2 hours ago', { exact: true })

        // THEN: the title wraps rather than truncates — every word of it is shown
        expect(await isCut(title)).toBe(false)
        expect(await lineCount(title)).toBeGreaterThan(1)
        const titleBox = await title.boundingBox()

        // AND: the metadata starts below the title, not beside it
        const metaBox = await meta.boundingBox()
        expect(metaBox?.y ?? 0).toBeGreaterThanOrEqual(
          (titleBox?.y ?? 0) + (titleBox?.height ?? 0) - 1
        )
      })

      await test.step('APP-LIST-ITEM-LAYOUT-002: an inline row, the default, keeps title and metadata on one line and truncates the title', async () => {
        // GIVEN: the same list with no itemLayout declared
        await startServerWithSchema(ticketsApp())

        // WHEN: the same long ticket is listed
        // The re-boot keeps this test's database: the first step's admin and ticket are still there.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.goto('/')
        const row = page
          .getByTestId('side-panel')
          .getByRole('listitem')
          .filter({ hasText: 'Payroll' })
        await expect(row).toBeVisible()
        const title = row.getByText(SUBJECT, { exact: true })
        const meta = row.getByText('2 hours ago', { exact: true })

        // THEN: the title is cut, on a single line
        expect(await lineCount(title)).toBe(1)
        expect(await isCut(title)).toBe(true)

        // AND: the metadata sits on the title's line, to its right
        const titleBox = await title.boundingBox()
        const metaBox = await meta.boundingBox()
        expect(metaBox?.x ?? 0).toBeGreaterThan(titleBox?.x ?? 0)
        expect(Math.abs((metaBox?.y ?? 0) - (titleBox?.y ?? 0))).toBeLessThan(titleBox?.height ?? 0)
      })

      await test.step('APP-LIST-ITEM-LAYOUT-003: a metadata entry carries classes of its own, and the other entries of the row keep the meta look', async () => {
        await emptyAppTables(executeQuery)
        // GIVEN: the late pieces of a content calendar, each row naming when it
        // was due in the error ink and its channel in the ordinary meta ink
        await startServerWithSchema({
          name: 'list-metadata-entry-classes',
          design: { colors: { error: 'oklch(0.53 0.17 25)' } },
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'pieces',
              fields: [
                { name: 'headline', type: 'single-line-text' as const },
                { name: 'due_label', type: 'single-line-text' as const },
                { name: 'channel', type: 'single-line-text' as const },
              ],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Late pieces', description: 'What is overdue' },
              components: [
                {
                  type: 'list' as const,
                  dataSource: { table: 'pieces' },
                  listDisplay: {
                    itemTemplate: {
                      title: '$record.headline',
                      metadata: [
                        { field: 'due_label', className: 'font-medium text-error' },
                        { field: 'channel' },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO pieces (headline, due_label, channel) VALUES ('Autumn pricing note', 'Due 6 Oct', 'Newsletter')",
        ])

        // WHEN: the list loads
        await page.goto('/')
        const row = page.getByRole('listitem').filter({ hasText: 'Autumn pricing note' })
        await expect(row).toBeVisible()

        // THEN: the due date carries the author's own classes (the className
        // passthrough is the customisation contract) and paints the error role
        const due = row.getByText('Due 6 Oct', { exact: true })
        await expect(due).toHaveClass(/\bfont-medium\b/)
        await expectTokenBound(due, 'color', ERROR_INK)

        // AND: the channel beside it is not
        await expectTokenNotBound(row.getByText('Newsletter', { exact: true }), 'color', ERROR_INK)
      })

      await test.step("APP-LIST-ITEM-LAYOUT-004: the list is shadcn/ui's Item group", async () => {
        await startServerWithSchema(inboxApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'lead@support.example', password: 'LeadPass123!' })
        await executeQuery(INBOX_ROWS)
        await page.goto('/inbox')
        const group = page.getByTestId('inbox').locator('[data-slot="item-group"]')
        await expect(group.locator('[data-slot="item"][data-list-item]')).toHaveCount(3)
        const row = group.locator('[data-slot="item"]').filter({ hasText: 'Marc Dubois' })
        await expect(row.locator('[data-slot="item-media"] img')).toBeAttached()
        await expect(row.locator('[data-slot="item-title"]')).toHaveText('Marc Dubois')
        await expect(row.locator('[data-slot="item-description"]')).toHaveText('Garage Dubois')
        await expect(row.locator('[data-slot="item-actions"] [data-slot="badge"]')).toHaveText(
          'Phone'
        )
        await expect(group.locator('[data-slot="item-separator"]')).toHaveCount(2)
      })

      await test.step('APP-LIST-ITEM-LAYOUT-005: the shell is outlined and a hovered row is muted', async () => {
        const group = page.getByTestId('inbox').locator('[data-slot="item-group"]')
        await expectTokenBound(group, 'border-top-color', LIST_BORDER)
        const marc = group.locator('[data-slot="item"]').filter({ hasText: 'Marc Dubois' })
        await marc.hover()
        await expectTokenBound(marc, 'background-color', LIST_MUTED)
      })

      await test.step("APP-LIST-ITEM-LAYOUT-006: an empty list's message is shadcn/ui's Empty", async () => {
        await page.goto('/archive')
        const empty = page.getByTestId('archive').locator('[data-slot="empty"]')
        await expect(empty).toHaveAttribute('data-list-empty', 'true')
        await expect(empty.locator('[data-slot="empty-title"]')).toHaveText(
          'No archived thread yet. Archive one from the inbox.'
        )
      })

      await test.step('APP-LIST-ITEM-LAYOUT-011: a body reading an undeclared field is refused, naming the page', async () => {
        const broken = {
          ...meetingFeedApp,
          pages: [
            {
              name: 'feed-broken',
              path: '/meetings/feed',
              meta: { lang: 'en-GB', title: 'Meeting feed', description: 'Every meeting' },
              components: [
                {
                  type: 'list' as const,
                  dataSource: { table: 'meeting_notes' },
                  listDisplay: {
                    itemTemplate: { title: '$record.title', body: '$record.summary' },
                  },
                },
              ],
            },
          ],
        }
        await expect(startServerWithSchema(broken)).rejects.toThrow(
          `Page "feed-broken": a list's body reads "summary", which table "meeting_notes" does not declare`
        )
      })

      await test.step('APP-LIST-ITEM-LAYOUT-007: each row draws its rich-text body whole under its title', async () => {
        await startServerWithSchema(meetingFeedApp, { freshDatabase: true })
        await executeQuery(MEETING_ROWS)
        await createAuthenticatedAdmin({ email: 'ines@team.example' })
        await page.goto('/meetings/feed')
        const feed = page.getByTestId('feed')
        const retro = bodyOf(feed, 'Sprint retro')
        await expect(retro.locator('li')).toHaveText([
          'Ship the invoice export on Thursday',
          'Move the stand-up to 9:30',
        ])
        await expect(retro).toContainText('Last point: Nadia books the room for the next retro.')
        await expect(bodyOf(feed, 'Budget review')).toHaveCount(0)
      })

      await test.step('APP-LIST-ITEM-LAYOUT-009: a rich-text body is sanitised', async () => {
        const vendor = bodyOf(page.getByTestId('feed'), 'Vendor call')
        await expect(vendor.locator('strong')).toHaveText('Agreed')
        expect(await page.evaluate(() => (window as { __feedPwned?: number }).__feedPwned)).toBe(
          undefined
        )
        await expect(vendor.locator('script, [onerror]')).toHaveCount(0)
      })

      await test.step('APP-LIST-ITEM-LAYOUT-008: a long-text body keeps its line breaks', async () => {
        await page.goto('/meetings/transcripts')
        const body = bodyOf(page.getByTestId('transcripts'), 'Sprint retro')
        await expect(body).toBeVisible()
        expect((await body.innerText()).trim().split('\n')).toEqual([
          'Nadia: we start at 9:30',
          'Leo: agreed',
          'Nadia: next retro on Friday',
        ])
      })

      await test.step('APP-LIST-ITEM-LAYOUT-010: a body field the reader may not read is drawn for no row', async () => {
        await page.goto('/meetings/private')
        await expect(bodyOf(page.getByTestId('private'), 'Sprint retro')).toHaveText(
          'Leo asked for a raise.'
        )
        await page.context().clearCookies()
        await createAuthenticatedMember({ email: 'leo@team.example' })
        await page.goto('/meetings/private')
        const list = page.getByTestId('private')
        await expect(
          list.locator('[data-list-item]').filter({ hasText: 'Sprint retro' })
        ).toBeVisible()
        await expect(list.locator('[data-list-body]')).toHaveCount(0)
        expect(await page.content()).not.toContain('private_notes')
      })

      await test.step('APP-LIST-ITEM-LAYOUT-012: a body past the bound is drawn cut, the records API serving it whole', async () => {
        await executeQuery(MORE_MEETING_ROWS)
        await page.goto('/meetings/feed')
        const feed = page.getByTestId('feed')
        await expect(feed.locator('[data-list-item]')).toHaveCount(5)
        await expect(bodyOf(feed, 'Sprint retro')).not.toHaveAttribute(
          'data-list-body-truncated',
          'true'
        )
        const offsite = bodyOf(feed, 'Quarterly offsite')
        await expect(offsite).toHaveAttribute('data-list-body-truncated', 'true')
        await expect(offsite).not.toContainText('Final sentence')
        expect((await offsite.innerText()).trim().endsWith('…')).toBe(true)
        const whole = await page.request.get('/api/tables/meeting_notes/records/4')
        expect(
          String(((await whole.json()) as { fields: Record<string, unknown> }).fields['notes'])
        ).toContain('Final sentence: the offsite closes with a dinner by the lake.')
      })

      await test.step('APP-LIST-ITEM-LAYOUT-013: the first page arrives drawn and is not read again on load', async () => {
        const reads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/meeting_notes/records')) reads.push(request.url())
        })
        const response = await page.goto('/meetings/feed')
        expect((await response?.text()) ?? '').toContain(
          'Last point: Nadia books the room for the next retro.'
        )
        await expect(bodyOf(page.getByTestId('feed'), 'Sprint retro')).toContainText(
          'Last point: Nadia books the room for the next retro.'
        )
        await waitForIslandReady(page)
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
        expect(reads).toEqual([])
      })

      await test.step('APP-LIST-ITEM-LAYOUT-014: a heading in a body is drawn two levels lower', async () => {
        const planning = bodyOf(page.getByTestId('feed'), 'Planning')
        const levels = await planning
          .locator('h1, h2, h3, h4, h5, h6')
          .evaluateAll((headings) => headings.map((h) => [h.tagName, h.textContent]))
        expect(levels).toEqual([
          ['H3', 'Agenda'],
          ['H4', 'Topics'],
          ['H6', 'Notes'],
        ])
      })

      await test.step('APP-LIST-ITEM-LAYOUT-012: a later page a reusable list reads draws its bodies as the first page does', async () => {
        const reads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/meeting_notes/records')) reads.push(request.url())
        })
        await page.goto('/meetings/paged')
        const paged = page.getByTestId('paged')
        // The first page: the budget review and the planning note, its headings lowered
        await expect(paged.locator('[data-list-item]')).toHaveCount(2)
        await expect(bodyOf(paged, 'Planning').locator('h3')).toHaveText('Agenda')
        // The second page, read by the list: the offsite cut, the retro whole
        await page.getByRole('button', { name: 'Load More' }).click()
        await expect(paged.locator('[data-list-item]')).toHaveCount(4)
        const offsite = bodyOf(paged, 'Quarterly offsite')
        await expect(offsite).toHaveAttribute('data-list-body-truncated', 'true')
        await expect(offsite).not.toContainText('Final sentence')
        expect((await offsite.innerText()).trim().endsWith('…')).toBe(true)
        await expect(bodyOf(paged, 'Sprint retro')).toContainText(
          'Last point: Nadia books the room for the next retro.'
        )
        expect(reads.some((url) => url.includes('listBody=notes'))).toBe(true)
      })

      await test.step('APP-LIST-ITEM-LAYOUT-010: a later read prepares no body its reader may not read, nor one no list declares', async () => {
        const answered = async (query: string) => {
          const response = await page.request.get(`/api/tables/meeting_notes/records?${query}`)
          expect(response.status()).toBe(200)
          const { records } = (await response.json()) as {
            records: { _listBody?: string; fields: Record<string, unknown> }[]
          }
          return records
        }
        // The note the feed declares is prepared for Leo
        expect((await answered('listBody=notes')).some((r) => r._listBody !== undefined)).toBe(true)
        // The private note, which he may not read, and a title no list draws as a body are not
        for (const query of [
          'listBody=private_notes',
          'listBody=title',
          'listBody=transcript%20',
        ]) {
          const records = await answered(query)
          expect(records.every((record) => record._listBody === undefined)).toBe(true)
        }
        expect(JSON.stringify(await answered('listBody=private_notes'))).not.toContain(
          'Leo asked for a raise'
        )
      })
    }
  )
})
