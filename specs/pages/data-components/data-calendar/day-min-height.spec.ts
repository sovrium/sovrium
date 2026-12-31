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
 * E2E specs for the floor height of a month view's day cells: `dayMinHeight`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-calendar/day-min-height.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MIN-HEIGHT
 *
 * Read at 800px and 1280px: below the small breakpoint a month view reads as an
 * agenda and has no day grid to measure. The measured cell is a day with no
 * event, so its height is the floor and nothing else.
 *
 * VACUITY: the floors (160px, then 224px) are set ABOVE the height the month
 * grid gives a day by default at each width (about 100px at 800px wide, about
 * 160px at 1280px), so neither assertion holds without the key.
 */

const editorialApp = {
  name: 'calendar-day-min-height',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'pieces',
      fields: [
        { name: 'headline', type: 'single-line-text' as const },
        { name: 'publish_on', type: 'date' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'calendar',
      path: '/calendar',
      meta: { lang: 'en-US', title: 'Editorial calendar', description: 'What ships when' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'pieces' },
          dateField: 'publish_on',
          labelField: 'headline',
          defaultView: 'month' as const,
          dayMinHeight: { mobile: '10rem', lg: '14rem' },
        },
      ],
    },
  ],
} as const

const emptyDayHeight = async (page: Page): Promise<number> => {
  // 2026-10-27 is a Tuesday in the October grid with no piece scheduled on it.
  const day = page.getByRole('cell', { name: 'October 27, 2026', exact: true })
  await expect(day).toBeVisible()
  const box = await day.boundingBox()
  return box?.height ?? 0
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MIN-HEIGHT: day cell floor', () => {
  test(
    'APP-CALENDAR-DAY-HEIGHT-001: an empty day cell is at least as tall as the floor for the breakpoint the screen is at',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an October editorial calendar with a 10rem (160px) floor, raised to 14rem (224px) from lg up
      await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
      await startServerWithSchema(editorialApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO pieces (headline, publish_on) VALUES ('Autumn pricing note', '2026-10-06')",
        "INSERT INTO pieces (headline, publish_on) VALUES ('Case study: Brasserie Exemple', '2026-10-15')",
      ])

      // WHEN: the month is read on an 800px screen (md, below lg)
      await page.setViewportSize({ width: 800, height: 1000 })
      await page.goto('/calendar')
      await expect(page.getByText('Autumn pricing note')).toBeVisible()

      // THEN: an empty day is at least 160px tall, and short of the lg floor
      const mdHeight = await emptyDayHeight(page)
      expect(mdHeight).toBeGreaterThanOrEqual(160)
      expect(mdHeight).toBeLessThan(224)

      // WHEN: the same month is read on a 1280px screen
      await page.setViewportSize({ width: 1280, height: 1000 })
      await page.reload()
      await expect(page.getByText('Autumn pricing note')).toBeVisible()

      // THEN: the empty day is at least 224px tall
      expect(await emptyDayHeight(page)).toBeGreaterThanOrEqual(224)
    }
  )

  test(
    'APP-CALENDAR-DAY-HEIGHT-REGRESSION: an editorial month keeps a taller day floor on a desktop than on a tablet',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-CALENDAR-DAY-HEIGHT-001: an empty day cell is at least as tall as the floor for the breakpoint the screen is at', async () => {
        // GIVEN: an October editorial calendar with a 10rem (160px) floor, raised to 14rem (224px) from lg up
        await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
        await startServerWithSchema(editorialApp)
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO pieces (headline, publish_on) VALUES ('Autumn pricing note', '2026-10-06')",
          "INSERT INTO pieces (headline, publish_on) VALUES ('Case study: Brasserie Exemple', '2026-10-15')",
        ])

        // WHEN: the month is read on an 800px screen (md, below lg)
        await page.setViewportSize({ width: 800, height: 1000 })
        await page.goto('/calendar')
        await expect(page.getByText('Autumn pricing note')).toBeVisible()

        // THEN: an empty day is at least 160px tall, and short of the lg floor
        const mdHeight = await emptyDayHeight(page)
        expect(mdHeight).toBeGreaterThanOrEqual(160)
        expect(mdHeight).toBeLessThan(224)

        // WHEN: the same month is read on a 1280px screen
        await page.setViewportSize({ width: 1280, height: 1000 })
        await page.reload()
        await expect(page.getByText('Autumn pricing note')).toBeVisible()

        // THEN: the empty day is at least 224px tall
        expect(await emptyDayHeight(page)).toBeGreaterThanOrEqual(224)
      })
    }
  )
})
