/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a KPI's `size` (per breakpoint) and `tone`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kpi.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KPI-SIZE-TONE
 */

const VALUE = '[data-role="kpi-value"]'

/**
 * The drawn height of a KPI value's text. Both values compared in a test show
 * the same figure, so their heights differ exactly when their type sizes do.
 */
const fontSize = async (locator: Locator): Promise<number> =>
  locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return Math.round(range.getBoundingClientRect().height * 100) / 100
  })

/** The warning colour role a `tone: warning` paints. */
const WARNING_INK = ['--color-warning'] as const

const eventsApp = (kpis: readonly Readonly<Record<string, unknown>>[]) =>
  ({
    name: 'kpi-size-and-tone',
    design: {
      colors: {
        success: 'oklch(0.52 0.12 155)',
        warning: 'oklch(0.5 0.12 75)',
        error: 'oklch(0.53 0.17 25)',
      },
    },
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'registrations',
        fields: [
          { name: 'attendee', type: 'single-line-text' as const },
          {
            name: 'state',
            type: 'single-select' as const,
            options: ['Confirmed', 'Waitlist'],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Event desk', description: 'Registrations at a glance' },
        components: [
          ...kpis.map((kpi, index) => ({
            type: 'kpi' as const,
            props: { 'data-testid': `kpi-${index}` },
            dataSource: { table: 'registrations' },
            kpiAggregate: { function: 'count' as const },
            ...kpi,
          })),
        ],
      },
    ],
  }) as const

const SEED = [
  "INSERT INTO registrations (attendee, state) VALUES ('Léa Garnier', 'Confirmed')",
  "INSERT INTO registrations (attendee, state) VALUES ('Omar Haddad', 'Waitlist')",
  "INSERT INTO registrations (attendee, state) VALUES ('Inès Morel', 'Waitlist')",
]

const kpiValue = (page: Page, index: number) => page.getByTestId(`kpi-${index}`).locator(VALUE)

/**
 * The type sizes of the two registrations KPIs, the responsive one then the
 * control. Each KPI reads its own figure, so both are awaited before either is
 * measured: a value not drawn yet has no height.
 */
const bothFontSizes = async (page: Page): Promise<readonly [number, number]> => {
  await expect(kpiValue(page, 0)).toHaveText('3')
  await expect(kpiValue(page, 1)).toHaveText('3')
  return [await fontSize(kpiValue(page, 0)), await fontSize(kpiValue(page, 1))]
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-SIZE-TONE: KPI size and tone', () => {
  test(
    'APP-KPI-SIZE-TONE-001: a per-breakpoint size draws the value smaller on a phone and at full size from md up',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a registrations KPI sized sm on a phone and md from md up, beside one of fixed size md
      await startServerWithSchema(
        eventsApp([
          { label: 'Registrations', size: { mobile: 'sm', md: 'md' } },
          { label: 'Registrations (control)', size: { mobile: 'md' } },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the desk is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')

      // THEN: the responsive KPI's value is smaller than the fixed-md control's
      const [onPhone, controlOnPhone] = await bothFontSizes(page)
      expect(onPhone).toBeLessThan(controlOnPhone)

      // WHEN: the same desk is read on a 1280px screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.reload()

      // THEN: both values are drawn at the same md size
      const [onDesktop, controlOnDesktop] = await bothFontSizes(page)
      expect(onDesktop).toBe(controlOnDesktop)
    }
  )

  test(
    'APP-KPI-SIZE-TONE-002: a tone paints the value in that colour, and a matching threshold wins over it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a waitlist KPI toned warning, the same KPI with no tone as a control, and a third toned warning but
      // whose threshold paints any value of 3 or more red
      await startServerWithSchema(
        eventsApp([
          {
            label: 'On the waitlist',
            dataSource: {
              table: 'registrations',
              filter: [{ field: 'state', operator: 'eq', value: 'Waitlist' }],
            },
            tone: 'warning',
          },
          {
            label: 'Waitlist (control)',
            dataSource: {
              table: 'registrations',
              filter: [{ field: 'state', operator: 'eq', value: 'Waitlist' }],
            },
          },
          {
            label: 'All registrations',
            tone: 'warning',
            thresholds: [{ value: 3, color: 'red' }],
          },
        ])
      )
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED)

      // WHEN: the desk loads
      await page.goto('/')
      await expect(kpiValue(page, 0)).toHaveText('2')

      // THEN: the waitlist value is drawn in the warning colour
      await expectTokenBound(kpiValue(page, 0), 'color', WARNING_INK)

      // AND: the same count with no tone is not — the colour came from the key
      await expect(kpiValue(page, 1)).toHaveText('2')
      await expectTokenNotBound(kpiValue(page, 1), 'color', WARNING_INK)

      // AND: the KPI whose threshold matched (3 reaches 3) is not — the threshold won
      await expect(kpiValue(page, 2)).toHaveText('3')
      await expectTokenNotBound(kpiValue(page, 2), 'color', WARNING_INK)
    }
  )

  test(
    'APP-KPI-SIZE-TONE-REGRESSION: an event desk sizes its figures per screen and tones its waitlist count',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-KPI-SIZE-TONE-001: a per-breakpoint size draws the value smaller on a phone and at full size from md up', async () => {
        // GIVEN: a registrations KPI sized sm on a phone and md from md up, beside one of fixed size md
        await startServerWithSchema(
          eventsApp([
            { label: 'Registrations', size: { mobile: 'sm', md: 'md' } },
            { label: 'Registrations (control)', size: { mobile: 'md' } },
          ])
        )
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED)

        // WHEN: the desk is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/')

        // THEN: the responsive KPI's value is smaller than the fixed-md control's
        const [onPhone, controlOnPhone] = await bothFontSizes(page)
        expect(onPhone).toBeLessThan(controlOnPhone)

        // WHEN: the same desk is read on a 1280px screen
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.reload()

        // THEN: both values are drawn at the same md size
        const [onDesktop, controlOnDesktop] = await bothFontSizes(page)
        expect(onDesktop).toBe(controlOnDesktop)
      })

      await test.step('APP-KPI-SIZE-TONE-002: a tone paints the value in that colour, and a matching threshold wins over it', async () => {
        // GIVEN: a waitlist KPI toned warning, the same KPI with no tone as a control, and a third toned warning but
        // whose threshold paints any value of 3 or more red
        await startServerWithSchema(
          eventsApp([
            {
              label: 'On the waitlist',
              dataSource: {
                table: 'registrations',
                filter: [{ field: 'state', operator: 'eq', value: 'Waitlist' }],
              },
              tone: 'warning',
            },
            {
              label: 'Waitlist (control)',
              dataSource: {
                table: 'registrations',
                filter: [{ field: 'state', operator: 'eq', value: 'Waitlist' }],
              },
            },
            {
              label: 'All registrations',
              tone: 'warning',
              thresholds: [{ value: 3, color: 'red' }],
            },
          ])
        )
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED is already in the database the first step seeded.

        // WHEN: the desk loads
        await page.goto('/')
        await expect(kpiValue(page, 0)).toHaveText('2')

        // THEN: the waitlist value is drawn in the warning colour
        await expectTokenBound(kpiValue(page, 0), 'color', WARNING_INK)

        // AND: the same count with no tone is not — the colour came from the key
        await expect(kpiValue(page, 1)).toHaveText('2')
        await expectTokenNotBound(kpiValue(page, 1), 'color', WARNING_INK)

        // AND: the KPI whose threshold matched (3 reaches 3) is not — the threshold won
        await expect(kpiValue(page, 2)).toHaveText('3')
        await expectTokenNotBound(kpiValue(page, 2), 'color', WARNING_INK)
      })
    }
  )
})
