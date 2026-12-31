/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the links of a sheet's `children`: an address written with
 * `$record.<field>` opens the address of the record the sheet opened on.
 *
 * Source: docs/user-stories/as-developer/pages/overlays/record-drawer-links.md
 *   → US-PAGES-OVERLAYS-RECORD-DRAWER-LINKS
 * Schema: src/domain/models/app/pages/components/component-types/overlays/drawer.ts
 *
 * Why a file of its own: US-PAGES-OVERLAYS-009, whose `children` criteria
 * live in `record-drawer.spec.ts`, is at its criteria cap, so this sub-story
 * holds the criteria and the spec file follows the story's path.
 *
 * The slot is drawn on the server before anyone knows which record the sheet
 * will open on, so its `$record.` tokens reach the browser as written and are
 * filled once the record lands. That holds for a link's `href` as for the slot's text. An address a
 * record value opens is held to one rule wherever it is written (a web address or a path on this
 * site at the head of an address, nothing otherwise), so the slot applies that rule in the browser
 * too.
 *
 * A sales team's week of client meetings: each meeting has a video link and a
 * room, and the calendar opens a meeting's sheet on a click.
 */

const meetingsApp = {
  name: 'record-drawer-links-app',
  tables: [
    {
      id: 1,
      name: 'meetings',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
        { id: 3, name: 'ends_at', type: 'datetime' as const },
        { id: 4, name: 'meet_url', type: 'single-line-text' as const },
        { id: 5, name: 'room', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'meetings',
      path: '/meetings',
      meta: { lang: 'en-US', title: 'Meetings', description: 'This week’s client meetings' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'meetings' },
          dateField: 'starts_at',
          endDateField: 'ends_at',
          labelField: 'title',
          defaultView: 'month' as const,
          calendarEvent: {
            onEventClick: { action: 'openSheet' as const, component: 'meeting-sheet' },
          },
        },
        {
          type: 'sheet' as const,
          id: 'meeting-sheet',
          canEdit: false,
          props: { title: '$record.title' },
          dataSource: { table: 'meetings' },
          recordFields: [{ name: 'starts_at', type: 'datetime', label: 'Starts' }],
          children: [
            {
              type: 'link' as const,
              content: 'Join the meeting',
              props: { href: '$record.meet_url' },
            },
            { type: 'link' as const, content: 'Room page', props: { href: '/rooms/$record.room' } },
            { type: 'text' as const, content: 'Meeting address: $record.meet_url' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A stored `meet_url` is a single-line text, so it can hold anything an
 * import writes: a video address, nothing, or a script address.
 */
const MEETING_ROWS = [
  "INSERT INTO meetings (id, title, starts_at, ends_at, meet_url, room) VALUES (30, 'Acme quarterly review', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', 'https://meet.example.com/room-30', 'north-4')",
  "INSERT INTO meetings (id, title, starts_at, ends_at, meet_url, room) VALUES (31, 'Globex onboarding', '2026-12-09T14:00:00Z', '2026-12-09T15:00:00Z', 'https://meet.example.com/room-31', 'south-2')",
  "INSERT INTO meetings (id, title, starts_at, ends_at, meet_url, room) VALUES (32, 'Initech walk-in', '2026-12-10T09:00:00Z', '2026-12-10T09:30:00Z', NULL, 'lobby')",
  "INSERT INTO meetings (id, title, starts_at, ends_at, meet_url, room) VALUES (33, 'Umbrella intro call', '2026-12-11T16:00:00Z', '2026-12-11T16:30:00Z', 'javascript:alert(document.cookie)', 'east-1')",
]

/** The sheet, once it shows the record it opened on (its title is the record's). */
const openSheet = async (page: Page, title: string): Promise<Locator> => {
  const sheet = page.getByRole('dialog', { name: title })
  await expect(sheet).toBeVisible()
  // Barrier: the record lands after the sheet opens, and the slot's text is
  // filled then. Both halves: the slot is drawn, and its text holds no token.
  const slot = sheet.locator('[data-drawer-children]')
  await expect(slot).toContainText('Meeting address:')
  await expect(slot).not.toContainText('$record.')
  return sheet
}

/** Open a meeting's sheet by clicking its event on the calendar. */
const clickMeeting = async (page: Page, title: string): Promise<Locator> => {
  await page
    .locator('[data-component="event-calendar"] .fc-event')
    .filter({ hasText: title })
    .click()
  return openSheet(page, title)
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-LINKS: a link in a sheet opens the record address', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-LINKS-001: a link in a sheet opened from a calendar event or from its address opens the record address, and a link writing a path opens that record page, never the token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the week's meetings, each with its video address and its room
      await page.clock.setFixedTime(new Date('2026-12-07T09:00:00Z'))
      await startServerWithSchema(meetingsApp)
      await executeQuery(MEETING_ROWS)
      await page.goto('/meetings')

      // WHEN: the account manager clicks the Acme review on the calendar
      const sheet = await clickMeeting(page, 'Acme quarterly review')

      // THEN: the text of the slot reads the record (the positive control: the
      // slot is filled, so an unfilled address below is the link's own fault)
      await expect(sheet).toContainText('Meeting address: https://meet.example.com/room-30')

      // AND: "Join the meeting" opens that meeting's video address
      await expect(sheet.getByRole('link', { name: 'Join the meeting' })).toHaveAttribute(
        'href',
        'https://meet.example.com/room-30'
      )

      // AND: "Room page" opens the page of that meeting's room on this site
      await expect(sheet.getByRole('link', { name: 'Room page' })).toHaveAttribute(
        'href',
        '/rooms/north-4'
      )

      // WHEN: the same sheet is opened on another meeting from its address, as
      // a link shared with a colleague would open it
      await page.goto('/meetings?record=31&drawer=meeting-sheet')
      const shared = await openSheet(page, 'Globex onboarding')

      // THEN: its links open the Globex meeting, not the one opened before
      await expect(shared.getByRole('link', { name: 'Join the meeting' })).toHaveAttribute(
        'href',
        'https://meet.example.com/room-31'
      )
      await expect(shared.getByRole('link', { name: 'Room page' })).toHaveAttribute(
        'href',
        '/rooms/south-2'
      )

      // AND: no address anywhere in the sheet still carries a token
      const addresses = await shared
        .locator('a[href]')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
      expect(addresses.length).toBeGreaterThanOrEqual(2)
      expect(addresses.filter((href) => href.includes('$record'))).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-LINKS-002: a record whose address is empty or is neither a web address nor a path on this site gives the link no address, neither the token nor that value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the week's meetings, one walk-in with no video address and one
      // imported intro call whose "address" is a script
      await page.clock.setFixedTime(new Date('2026-12-07T09:00:00Z'))
      await startServerWithSchema(meetingsApp)
      await executeQuery(MEETING_ROWS)
      await page.goto('/meetings')

      // WHEN: the walk-in's sheet is opened from the calendar
      const walkIn = await clickMeeting(page, 'Initech walk-in')
      const walkInJoin = walkIn.getByText('Join the meeting', { exact: true })

      // THEN: its room link still works (the control: the slot was filled)
      await expect(walkIn.getByRole('link', { name: 'Room page' })).toHaveAttribute(
        'href',
        '/rooms/lobby'
      )

      // AND: "Join the meeting" opens nothing: no address, not the token
      await expect(walkInJoin).toBeVisible()
      expect(await walkInJoin.evaluate((link) => link.getAttribute('href') ?? '')).toBe('')

      // WHEN: the intro call's sheet is opened from the calendar
      await page.keyboard.press('Escape')
      await expect(walkIn).toBeHidden()
      const intro = await clickMeeting(page, 'Umbrella intro call')
      const introJoin = intro.getByText('Join the meeting', { exact: true })

      // THEN: the room link works, and "Join the meeting" carries no address:
      // neither the token nor the script
      await expect(intro.getByRole('link', { name: 'Room page' })).toHaveAttribute(
        'href',
        '/rooms/east-1'
      )
      await expect(introJoin).toBeVisible()
      const introHref = await introJoin.evaluate((link) => link.getAttribute('href') ?? '')
      expect(introHref).toBe('')

      // AND: following it runs nothing and leaves the page where it is
      const dialogs: string[] = []
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
      })
      await introJoin.click()
      await expect(page).toHaveURL(/\/meetings/)
      expect(dialogs).toEqual([])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-LINKS-REGRESSION: a reader opens the day meetings from the calendar and joins each one from its sheet',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // One boot serves every step: the same app and the same week of meetings.
      await page.clock.setFixedTime(new Date('2026-12-07T09:00:00Z'))
      await startServerWithSchema(meetingsApp)
      await executeQuery(MEETING_ROWS)
      await page.goto('/meetings')

      await test.step('APP-PAGES-RECORD-DRAWER-LINKS-001: the links of a sheet opened from the calendar, then from its address, open that record', async () => {
        const sheet = await clickMeeting(page, 'Acme quarterly review')
        await expect(sheet.getByRole('link', { name: 'Join the meeting' })).toHaveAttribute(
          'href',
          'https://meet.example.com/room-30'
        )
        await expect(sheet.getByRole('link', { name: 'Room page' })).toHaveAttribute(
          'href',
          '/rooms/north-4'
        )

        await page.goto('/meetings?record=31&drawer=meeting-sheet')
        const shared = await openSheet(page, 'Globex onboarding')
        await expect(shared.getByRole('link', { name: 'Join the meeting' })).toHaveAttribute(
          'href',
          'https://meet.example.com/room-31'
        )
        await page.keyboard.press('Escape')
        await expect(shared).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-LINKS-002: an empty or script address gives the link no address', async () => {
        const walkIn = await clickMeeting(page, 'Initech walk-in')
        const walkInJoin = walkIn.getByText('Join the meeting', { exact: true })
        await expect(walkInJoin).toBeVisible()
        expect(await walkInJoin.evaluate((link) => link.getAttribute('href') ?? '')).toBe('')
        await page.keyboard.press('Escape')
        await expect(walkIn).toBeHidden()

        const intro = await clickMeeting(page, 'Umbrella intro call')
        const introJoin = intro.getByText('Join the meeting', { exact: true })
        await expect(introJoin).toBeVisible()
        expect(await introJoin.evaluate((link) => link.getAttribute('href') ?? '')).toBe('')
        await expect(intro.getByRole('link', { name: 'Room page' })).toHaveAttribute(
          'href',
          '/rooms/east-1'
        )
      })
    }
  )
})
