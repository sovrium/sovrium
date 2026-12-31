/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the event calendar's toolbar on a phone.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-calendar/phone-toolbar.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-PHONE-TOOLBAR
 * Source: src/presentation/islands/calendar/calendar-toolbar.tsx
 * Source: src/presentation/design/calendar-default-classes.ts
 *
 * The arrows, Today, the period title and the view switch share the toolbar, and the title is the
 * only item allowed to shrink: on a phone the row must wrap before the title gives up its width.
 * The clock is pinned to the week of 26 October on a French page, whose title spans two months and
 * is the longest the toolbar prints.
 */

/** A Wednesday inside the week of 26 October 2026 — « 26 oct. – 1 nov. 2026 ». */
const PINNED_NOW = new Date('2026-10-28T09:00:00Z')

const studioAgendaApp = {
  name: 'calendar-phone-toolbar',
  tables: [
    {
      name: 'sessions',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'client', type: 'single-line-text' as const },
        { name: 'starts_at', type: 'datetime' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'agenda',
      path: '/agenda',
      meta: { lang: 'fr-FR', title: 'Agenda du studio', description: 'Séances photo du studio' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'sessions' },
          dateField: 'starts_at',
          labelField: 'client',
          defaultView: 'week' as const,
        },
      ],
    },
  ],
} as const

const SESSION = [
  "INSERT INTO sessions (client, starts_at) VALUES ('Maison Verlaine', '2026-10-28 10:00:00')",
]

const TITLE = '[data-calendar-toolbar] .sv-calendar-title'

/** The title's box against the text it holds, once the toolbar is drawn. */
const titleFit = async (page: Page): Promise<{ scroll: number; client: number }> => {
  await expect(page.locator(TITLE)).toHaveText(/\d{4}$/)
  return page.locator(TITLE).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
}

/** Assert the toolbar of an agenda read at `width` shows its whole period title. */
const expectWholeTitleAt = async (page: Page, width: number): Promise<void> => {
  await page.setViewportSize({ width, height: 844 })
  await page.goto('/agenda')
  const fit = await titleFit(page)
  expect(fit.client, `title box at ${width}px`).toBeGreaterThan(0)
  expect(fit.scroll, `title text at ${width}px`).toBeLessThanOrEqual(fit.client)
  // The view switch is still drawn, its pressed view visible
  await expect(page.locator('[data-calendar-toolbar] [aria-pressed="true"]')).toBeVisible()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-PHONE-TOOLBAR: the toolbar on a phone', () => {
  test(
    'APP-CALENDAR-PHONE-TOOLBAR-001: on a phone the toolbar wraps before it cuts the period title, which reads in full',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French studio agenda on its week of 26 October, one session in it
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(SESSION)
      await page.clock.setFixedTime(PINNED_NOW)

      // WHEN: the agenda is opened on a 360px phone
      // THEN: the title box holds its whole text, and the view switch is still drawn
      await expectWholeTitleAt(page, 360)
    }
  )

  test(
    'APP-CALENDAR-PHONE-TOOLBAR-REGRESSION: a studio manager reads which week her phone shows',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French studio agenda on its week of 26 October
      await startServerWithSchema(studioAgendaApp)
      await executeQuery(SESSION)
      await page.clock.setFixedTime(PINNED_NOW)

      await test.step('APP-CALENDAR-PHONE-TOOLBAR-001: on a phone the toolbar wraps before it cuts the period title', async () => {
        await expectWholeTitleAt(page, 360)
      })
    }
  )
})
