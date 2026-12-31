/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `notification-bell` component
 *
 * User Story: US-PAGES-NAVIGATION-NOTIFICATION-BELL
 * Source: src/domain/models/app/pages/components/component-types/navigation/notification-bell.ts
 *
 * A bell in the top bar reads the signed-in member's own notifications from
 * the store the top-level `notifications` key declares: a trigger carrying her
 * unread count, rising live as notifications are created for her, and a
 * popover listing the latest ones. Opening it marks nothing read; clicking an
 * item marks that item read and opens its source; "Mark all read" is the one
 * explicit way to clear the rest. An anonymous visitor gets no bell.
 */

const PASSWORD = 'AtelierBell2026!'
const INES = { email: 'ines.ferrand@atelier.example', password: PASSWORD, name: 'Inès Ferrand' }
const LEA = { email: 'lea.garnier@atelier.example', password: PASSWORD, name: 'Léa Garnier' }
const THEO = { email: 'theo.lemaire@atelier.example', password: PASSWORD, name: 'Théo Lemaire' }

/**
 * An atelier whose members are notified when a comment on a ticket mentions
 * them, with a bell in the top bar of every page and a page per ticket.
 */
const atelierApp = {
  name: 'atelier-bell',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        comment: ['admin', 'member'] as const,
      },
    },
  ],
  notifications: {
    kinds: [{ name: 'mention', label: 'Mentions', channels: { inApp: true, email: false } }],
  },
  automations: [
    {
      name: 'notify-mentions',
      trigger: { type: 'comment' as const, table: 'tickets', filter: { mentionsOnly: true } },
      actions: [
        {
          name: 'notify',
          type: 'notification' as const,
          operator: 'create' as const,
          props: {
            kind: 'mention',
            recipients: '{{trigger.mentions}}',
            source: { table: 'tickets', recordId: '{{trigger.record.id}}' },
            title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.title}}',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Atelier', description: 'The atelier desk' },
      components: [
        {
          type: 'notification-bell' as const,
          label: 'Notifications',
          emptyLabel: 'Nothing new',
          markAllLabel: 'Mark all read',
          sourceHrefs: { tickets: '/tickets/{recordId}' },
        },
        { type: 'text' as const, element: 'h1' as const, content: 'Atelier desk' },
      ],
    },
    {
      name: 'ticket',
      path: '/tickets/:id',
      dataSource: { table: 'tickets', mode: 'single' as const, param: 'id' },
      meta: { lang: 'en-US', title: 'Ticket', description: 'One ticket of the atelier' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
}

/** Another person's browser on the same server, signed in as `credentials`. */
const openDesk = async (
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

/** Open a ticket as whoever `request` is signed in as; answers its id. */
const openTicket = async (request: APIRequestContext, title: string): Promise<string> => {
  const created = await request.post('/api/tables/tickets/records', { data: { fields: { title } } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

/** Comment on a ticket mentioning `userId`, as whoever `request` is signed in as. */
const mention = async (
  request: APIRequestContext,
  ticket: string,
  userId: string,
  text: string
) => {
  const posted = await request.post(`/api/tables/tickets/records/${ticket}/comments`, {
    data: { content: `@[${userId}] ${text}`, mentions: [userId] },
  })
  expect(posted.status(), await posted.text()).toBe(201)
}

/** The signed-in person's unread count, as the store answers it. */
const unreadCount = async (request: APIRequestContext): Promise<number> => {
  const listed = await request.get('/api/notifications')
  expect(listed.status(), await listed.text()).toBe(200)
  return ((await listed.json()) as { readonly unreadCount: number }).unreadCount
}

/** The bell's trigger: a button named by the bell's label. */
const bell = (page: Page) => page.getByRole('button', { name: /^Notifications/ })

/** The bell's open popover. */
const bellPanel = (page: Page) => page.getByRole('dialog', { name: 'Notifications' })

test.describe('US-PAGES-NAVIGATION-NOTIFICATION-BELL: Notification bell', () => {
  test(
    "APP-PAGES-NOTIFICATION-BELL-001: a member's bell shows her unread count, and the count rises without a reload when a notification is created for her",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inès opened a ticket; Léa is a member with the desk open and nothing new
      await startServerWithSchema(atelierApp)
      await createAuthenticatedAdmin(INES)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.goto('/')
      await expect(bell(page)).toBeVisible()
      await expect(bell(page)).not.toContainText(/\d/)
      await page.evaluate(() => {
        ;(window as unknown as { deskMarker: string }).deskMarker = 'still-here'
      })
      const ines = await openDesk(browser, page, INES)
      const ticket = await openTicket(ines.request, 'Lefort kitchen worktop')

      // WHEN: Inès mentions Léa on the ticket
      await mention(ines.request, ticket, lea.id, 'can you check the oak delivery?')

      // THEN: Léa's bell reads 1, without the page being loaded again
      await expect(bell(page)).toContainText('1', { timeout: 15_000 })
      expect(
        await page.evaluate(() => (window as unknown as { deskMarker?: string }).deskMarker)
      ).toBe('still-here')

      // WHEN: Inès mentions her a second time
      await mention(ines.request, ticket, lea.id, 'and the hinges, please.')

      // THEN: the bell reads 2, still without a reload
      await expect(bell(page)).toContainText('2', { timeout: 15_000 })
      expect(
        await page.evaluate(() => (window as unknown as { deskMarker?: string }).deskMarker)
      ).toBe('still-here')
      await ines.close()
    }
  )

  test(
    'APP-PAGES-NOTIFICATION-BELL-002: opening the bell marks nothing read, and clicking one notification marks only that one read and opens its ticket',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Léa has two unread mentions, one on each of two tickets
      await startServerWithSchema(atelierApp)
      await createAuthenticatedAdmin(INES)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.goto('/')
      const ines = await openDesk(browser, page, INES)
      const worktop = await openTicket(ines.request, 'Lefort kitchen worktop')
      const staircase = await openTicket(ines.request, 'Tanneurs staircase')
      await mention(ines.request, worktop, lea.id, 'oak delivery?')
      await mention(ines.request, staircase, lea.id, 'treads are cut.')
      await expect.poll(() => unreadCount(request), { timeout: 15_000 }).toBe(2)

      // WHEN: she opens the bell
      await page.reload()
      await bell(page).click()

      // THEN: both are listed, newest first, and opening marked neither read
      const panel = bellPanel(page)
      await expect(panel.getByRole('link')).toHaveCount(2)
      await expect(panel.getByRole('link').first()).toContainText(
        'Inès Ferrand mentioned you on Tanneurs staircase'
      )
      expect(await unreadCount(request)).toBe(2)

      // WHEN: she clicks the worktop notification
      await panel.getByRole('link', { name: /Lefort kitchen worktop/ }).click()

      // THEN: she lands on the worktop ticket
      await expect(page).toHaveURL(`/tickets/${worktop}`)
      await expect(page.getByRole('heading', { name: 'Lefort kitchen worktop' })).toBeVisible()

      // AND: that notification alone is read; the staircase one stays unread
      const listed = (await (await request.get('/api/notifications')).json()) as {
        readonly notifications: ReadonlyArray<{
          readonly read: boolean
          readonly source: { readonly recordId: string } | null
        }>
        readonly unreadCount: number
      }
      expect(listed.unreadCount).toBe(1)
      expect(listed.notifications.find((n) => n.source?.recordId === worktop)?.read).toBe(true)
      expect(listed.notifications.find((n) => n.source?.recordId === staircase)?.read).toBe(false)
      await ines.close()
    }
  )

  test(
    'APP-PAGES-NOTIFICATION-BELL-003: "Mark all read" clears the count and marks every notification read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Léa has two unread mentions
      await startServerWithSchema(atelierApp)
      await createAuthenticatedAdmin(INES)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.goto('/')
      const ines = await openDesk(browser, page, INES)
      const ticket = await openTicket(ines.request, 'Lefort kitchen worktop')
      await mention(ines.request, ticket, lea.id, 'oak delivery?')
      await mention(ines.request, ticket, lea.id, 'and the hinges.')
      await expect.poll(() => unreadCount(request), { timeout: 15_000 }).toBe(2)
      await page.reload()
      await expect(bell(page)).toContainText('2')

      // WHEN: she opens the bell and presses "Mark all read"
      await bell(page).click()
      await bellPanel(page).getByRole('button', { name: 'Mark all read' }).click()

      // THEN: the count is gone from the bell, and the store agrees
      await expect(bell(page)).not.toContainText(/\d/)
      expect(await unreadCount(request)).toBe(0)

      // AND: both are still listed, now as read
      await expect(bellPanel(page).getByRole('link')).toHaveCount(2)
      await ines.close()
    }
  )

  test(
    'APP-PAGES-NOTIFICATION-BELL-004: a member with no notifications opens the bell to its empty label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa is a member nobody has mentioned
      await startServerWithSchema(atelierApp)
      await createAuthenticatedMember(LEA)
      await page.goto('/')

      // WHEN: she opens the bell
      await bell(page).click()

      // THEN: it says there is nothing new, and offers nothing to mark
      await expect(bellPanel(page).getByText('Nothing new')).toBeVisible()
      await expect(bellPanel(page).getByRole('link')).toHaveCount(0)
      await expect(bellPanel(page).getByRole('button', { name: 'Mark all read' })).toHaveCount(0)
    }
  )

  test(
    "APP-PAGES-NOTIFICATION-BELL-005: an anonymous visitor gets no bell, and a member's bell never lists a colleague's notifications",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Léa has one mention; Théo, a colleague, has none
      await startServerWithSchema(atelierApp)
      await createAuthenticatedAdmin(INES)
      await createAuthenticatedMember(THEO)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.goto('/')
      const ines = await openDesk(browser, page, INES)
      const ticket = await openTicket(ines.request, 'Lefort kitchen worktop')
      await mention(ines.request, ticket, lea.id, 'oak delivery?')

      // THEN: Léa's bell lists it (the positive control)
      await expect(bell(page)).toContainText('1', { timeout: 15_000 })

      // WHEN: Théo opens the desk
      const theo = await openDesk(browser, page, THEO)
      const theoPage = await theo.newPage()
      await theoPage.goto('/')
      await bell(theoPage).click()

      // THEN: his bell lists nothing of Léa's
      await expect(bellPanel(theoPage).getByText('Nothing new')).toBeVisible()
      await expect(bellPanel(theoPage)).not.toContainText('Lefort kitchen worktop')

      // WHEN: a visitor who is not signed in opens the desk
      const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const visitorPage = await visitor.newPage()
      const notificationReads: string[] = []
      visitorPage.on('request', (sent) => {
        if (new URL(sent.url()).pathname.startsWith('/api/notifications')) {
          notificationReads.push(sent.url())
        }
      })
      await visitorPage.goto('/')

      // THEN: the page is there with no bell, and nothing asked for notifications
      await expect(visitorPage.getByRole('heading', { name: 'Atelier desk' })).toBeVisible()
      await expect(bell(visitorPage)).toHaveCount(0)
      expect(notificationReads).toEqual([])
      await Promise.all([ines.close(), theo.close(), visitor.close()])
    }
  )

  test(
    'APP-PAGES-NOTIFICATION-BELL-REGRESSION: a member is told of a mention live, reads it from the bell, and clears the rest',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema(atelierApp)
      await createAuthenticatedAdmin(INES)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.goto('/')
      const ines = await openDesk(browser, page, INES)
      const worktop = await openTicket(ines.request, 'Lefort kitchen worktop')
      const staircase = await openTicket(ines.request, 'Tanneurs staircase')

      await test.step('APP-PAGES-NOTIFICATION-BELL-004: with no notifications the bell opens to its empty label', async () => {
        await bell(page).click()
        await expect(bellPanel(page).getByText('Nothing new')).toBeVisible()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-NOTIFICATION-BELL-001: the count rises without a reload', async () => {
        await mention(ines.request, worktop, lea.id, 'oak delivery?')
        await expect(bell(page)).toContainText('1', { timeout: 15_000 })
        await mention(ines.request, staircase, lea.id, 'treads are cut.')
        await expect(bell(page)).toContainText('2', { timeout: 15_000 })
      })

      await test.step('APP-PAGES-NOTIFICATION-BELL-002: clicking one marks only it read and opens its ticket', async () => {
        await bell(page).click()
        expect(await unreadCount(request)).toBe(2)
        await bellPanel(page)
          .getByRole('link', { name: /Lefort kitchen worktop/ })
          .click()
        await expect(page).toHaveURL(`/tickets/${worktop}`)
        expect(await unreadCount(request)).toBe(1)
      })

      await test.step('APP-PAGES-NOTIFICATION-BELL-003: "Mark all read" clears the count', async () => {
        await page.goto('/')
        await bell(page).click()
        await bellPanel(page).getByRole('button', { name: 'Mark all read' }).click()
        await expect(bell(page)).not.toContainText(/\d/)
        expect(await unreadCount(request)).toBe(0)
      })

      await test.step('APP-PAGES-NOTIFICATION-BELL-005: an anonymous visitor gets no bell', async () => {
        const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const visitorPage = await visitor.newPage()
        await visitorPage.goto('/')
        await expect(visitorPage.getByRole('heading', { name: 'Atelier desk' })).toBeVisible()
        await expect(bell(visitorPage)).toHaveCount(0)
        await visitor.close()
      })

      await ines.close()

      await test.step('APP-PAGES-NOTIFICATION-BELL-006: a bell in a sidebar header opens its panel inside the screen, on a desktop and from the phone drawer', async () => {
        await startServerWithSchema(sidebarBellApp, { freshDatabase: true })
        await createAuthenticatedMember(LEA)
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/')
        await bell(page).click()
        const desktop = await panelBox(page)
        expect(desktop.x).toBeGreaterThanOrEqual(0)
        expect(desktop.x + desktop.width).toBeLessThanOrEqual(1280)
        await page.keyboard.press('Escape')
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 844 })
          await page.goto('/')
          await page.getByRole('button', { name: 'Menu' }).click()
          await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible()
          await bell(page).click()
          const phone = await panelBox(page)
          expect(phone.x, `at ${width} px`).toBeGreaterThanOrEqual(0)
          expect(phone.x + phone.width, `at ${width} px`).toBeLessThanOrEqual(width)
          expect(phone.width, `at ${width} px`).toBeLessThanOrEqual(width - 32)
        }
      })

      await test.step("APP-PAGES-NOTIFICATION-BELL-007: the bell's panel keeps the keyboard contract of every popover, in the phone drawer too", async () => {
        await startServerWithSchema(sidebarBellApp, { freshDatabase: true })
        await createAuthenticatedAdmin(INES)
        const { user: member } = await createAuthenticatedMember(LEA)
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/')
        const author = await openDesk(browser, page, INES)
        const ticket = await openTicket(author.request, 'Lefort kitchen worktop')
        await mention(author.request, ticket, member.id, 'can you check the oak delivery?')
        await mention(author.request, ticket, member.id, 'and the hinges, please.')
        await author.close()
        await page.goto('/')
        await expect(bell(page)).toContainText('2', { timeout: 15_000 })
        const panel = bellPanel(page)
        const controls = panel.locator('a, button')
        await bell(page).focus()
        await page.keyboard.press('Enter')
        await expect(panel).toBeVisible()
        await expect(controls.first()).toBeFocused()
        const count = await controls.count()
        expect(count).toBeGreaterThanOrEqual(3)
        for (let index = 1; index < count; index += 1) {
          await page.keyboard.press('Tab')
          await expect(controls.nth(index)).toBeFocused()
        }
        await expect(panel.getByRole('button', { name: 'Mark all read' })).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(panel).toBeHidden()
        await expect(page.getByRole('link', { name: 'Atelier desk' })).toBeFocused()
        await bell(page).click()
        await expect(controls.first()).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(panel).toBeHidden()
        await expect(bell(page)).toBeFocused()
        await bell(page).click()
        await expect(panel).toBeVisible()
        await bell(page).click()
        await expect(panel).toBeHidden()
        await page.waitForTimeout(300)
        await expect(panel).toBeHidden()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/')
        await page.getByRole('button', { name: 'Menu' }).click()
        const drawer = page.getByRole('dialog', { name: 'Menu' })
        await expect(drawer).toBeVisible()
        await bell(page).click()
        await expect(panel).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(panel).toBeHidden()
        await expect(drawer).toBeVisible()
        await expect(bell(page)).toBeFocused()
      })
    }
  )
})

// ============================================================================
// The bell's panel opens inside the screen (APP-PAGES-NOTIFICATION-BELL-006)
//
// The panel opens on the side that has room, so a bell in a sidebar header does not open it past
// the left edge of the screen, and on a phone it fits the screen.
// ============================================================================

/** The atelier desk with the bell in its sidebar's header, the sidebar a drawer on a phone. */
const sidebarBellApp = {
  ...atelierApp,
  pages: atelierApp.pages.map((entry) =>
    entry.name !== 'home'
      ? entry
      : {
          ...entry,
          components: [
            {
              type: 'sidebar' as const,
              drawer: { below: 'md' as const, label: 'Menu' },
              header: [entry.components[0]],
              groups: [{ label: 'Desk', items: [{ label: 'Atelier desk', href: '/' }] }],
            },
            { type: 'text' as const, element: 'h1' as const, content: 'Atelier desk' },
          ],
        }
  ),
}

/** The open panel's box against the viewport's width. */
const panelBox = async (page: Page) => {
  const panel = bellPanel(page)
  await expect(panel).toBeVisible()
  const box = await panel.boundingBox()
  expect(box).not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}

test.describe('US-PAGES-NAVIGATION-NOTIFICATION-BELL: the panel opens inside the screen', () => {
  test(
    "APP-PAGES-NOTIFICATION-BELL-006: a bell in a sidebar's header opens its panel inside the screen on a desktop, and from the phone drawer at 390 and 320 pixels, where the panel is no wider than the screen less a gutter",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa, a member, on the desk whose sidebar header holds the bell
      await startServerWithSchema(sidebarBellApp)
      await createAuthenticatedMember(LEA)

      // WHEN: she opens the bell on a desktop 1280 pixels wide
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/')
      await bell(page).click()

      // THEN: the whole panel lies inside the screen
      const desktop = await panelBox(page)
      expect(desktop.x).toBeGreaterThanOrEqual(0)
      expect(desktop.x + desktop.width).toBeLessThanOrEqual(1280)
      await page.keyboard.press('Escape')

      // WHEN / THEN: from the menu drawer on a phone 390 pixels wide, and at 320
      //             pixels (a 1280 window zoomed to 400 %), the panel lies inside
      //             the screen, no wider than it less a 16 px gutter on each side
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        await page.goto('/')
        await page.getByRole('button', { name: 'Menu' }).click()
        await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible()
        await bell(page).click()
        const phone = await panelBox(page)
        expect(phone.x, `at ${width} px`).toBeGreaterThanOrEqual(0)
        expect(phone.x + phone.width, `at ${width} px`).toBeLessThanOrEqual(width)
        expect(phone.width, `at ${width} px`).toBeLessThanOrEqual(width - 32)
      }
    }
  )

  test(
    "APP-PAGES-NOTIFICATION-BELL-007: the bell's panel keeps the keyboard contract of every popover: focus moves into it, Tab walks its controls and leaving it closes it, Escape closes it onto the bell (in the phone drawer too, which stays open), and a second press on the bell closes it",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Léa, a member mentioned twice by Inès, on the desk whose sidebar header holds the bell
      await startServerWithSchema(sidebarBellApp)
      await createAuthenticatedAdmin(INES)
      const { user: lea } = await createAuthenticatedMember(LEA)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/')
      const ines = await openDesk(browser, page, INES)
      const ticket = await openTicket(ines.request, 'Lefort kitchen worktop')
      await mention(ines.request, ticket, lea.id, 'can you check the oak delivery?')
      await mention(ines.request, ticket, lea.id, 'and the hinges, please.')
      await ines.close()
      await page.goto('/')
      await expect(bell(page)).toContainText('2', { timeout: 15_000 })
      const panel = bellPanel(page)
      const controls = panel.locator('a, button')

      // WHEN: she presses the bell
      await bell(page).focus()
      await page.keyboard.press('Enter')

      // THEN: the panel opens and focus is on its first control
      await expect(panel).toBeVisible()
      await expect(controls.first()).toBeFocused()

      // WHEN / THEN: Tab walks each notification, then "Mark all read"
      const count = await controls.count()
      expect(count).toBeGreaterThanOrEqual(3)
      for (let index = 1; index < count; index += 1) {
        await page.keyboard.press('Tab')
        await expect(controls.nth(index)).toBeFocused()
      }
      await expect(panel.getByRole('button', { name: 'Mark all read' })).toBeFocused()

      // WHEN: she tabs past the last control
      await page.keyboard.press('Tab')

      // THEN: the panel closes and focus goes on in the page order, to the sidebar's entry
      await expect(panel).toBeHidden()
      await expect(page.getByRole('link', { name: 'Atelier desk' })).toBeFocused()

      // WHEN: she opens it again and presses Escape from a notification
      await bell(page).click()
      await expect(controls.first()).toBeFocused()
      await page.keyboard.press('Escape')

      // THEN: the panel closes with focus on the bell
      await expect(panel).toBeHidden()
      await expect(bell(page)).toBeFocused()

      // WHEN: she presses the bell twice
      await bell(page).click()
      await expect(panel).toBeVisible()
      await bell(page).click()

      // THEN: the second press closes it, and it does not open again
      await expect(panel).toBeHidden()
      await page.waitForTimeout(300)
      await expect(panel).toBeHidden()

      // WHEN: on a phone, she opens the bell from the menu drawer and presses Escape
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')
      await page.getByRole('button', { name: 'Menu' }).click()
      const drawer = page.getByRole('dialog', { name: 'Menu' })
      await expect(drawer).toBeVisible()
      await bell(page).click()
      await expect(panel).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: only the panel closes; the drawer stays open, focus on the bell
      await expect(panel).toBeHidden()
      await expect(drawer).toBeVisible()
      await expect(bell(page)).toBeFocused()
    }
  )
})
