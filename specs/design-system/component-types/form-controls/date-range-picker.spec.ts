/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `date-range-picker` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-DATE-RANGE-PICKER
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/date-range-picker.ts
 *
 * ─── THE PRESET CRITERION IS THE TYPE'S REASON TO EXIST ─────────────────────
 *
 * `date-picker` already has a `range` mode. What it cannot have is "this
 * month", because the dates have to be computed when the panel opens rather
 * than written in the config — which is exactly why `-004` asserts the SHAPE of
 * the resulting interval (first day of a month, last day of the same month)
 * rather than two literal dates. A test that pinned literal dates would be
 * wrong by the first of the next month, and would be asserting the clock rather
 * than the computation.
 *
 * ─── AND ONE VALUE, NOT TWO ─────────────────────────────────────────────────
 *
 * `-006` asserts the submitted shape: one field carrying an ISO 8601 interval.
 * The alternative the schema refuses — `periodFrom` + `periodTo` — would let a
 * half-submitted period exist, and a period is not a thing that can be half
 * there. Only a test on the submitted fields can tell the two designs apart.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-date-range-picker-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The date-range-picker component type' },
      components,
    },
  ],
})

/** A period inside 2026, well away from any boundary the tests care about. */
const SEPTEMBER = '2026-09-01/2026-09-30'

/** The fixtures the shared criterion body below reads. */
type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

/**
 * APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-007, as one callable body: the @spec test below
 * and the regression both run it, so the two cannot drift apart.
 *
 * The `expect` PREFIX is load-bearing, not a naming preference. A factored criterion leaves no
 * literal `expect(` in the test body that calls it, and `check-progress`'s zero-assertion rule
 * reads the body statically — so a helper named otherwise would read as a test that asserts
 * nothing. The prefix is the same transitive-assertion convention the
 * `expect401Unauthorized`-style fixture helpers rely on.
 */
const expectPanelFitsAPhone = async ({ page, startServerWithSchema }: Fixtures) => {
  // GIVEN: A phone-width viewport, and a picker that says nothing about
  // months — so it takes the two-calendar default, which is the shape a
  // narrow screen has to cope with. `months: 1` is the author's escape
  // hatch and cannot be the answer here: an author writing one config for
  // every screen never gets to choose per width
  await page.setViewportSize({ width: 375, height: 800 })
  await startServerWithSchema(
    buildApp([
      {
        type: 'date-range-picker',
        label: 'Period',
        name: 'period',
        value: SEPTEMBER,
        presets: ['this-month', 'last-month', 'this-quarter'],
        props: { 'data-testid': 'period' },
      },
    ])
  )

  // WHEN: The panel is opened
  await page.goto('/kit')
  await waitForIslandReady(page, '[data-island="date-range-picker"]')
  await page.getByTestId('period').locator('[data-date-range-trigger]').click()
  const panel = page.getByTestId('period').locator('[data-date-range-panel]')
  await expect(panel).toBeVisible()

  // THEN: It fits the screen it opened on.
  //
  // A panel wider than the viewport would leave the second calendar drawn, clipped, and
  // unreachable: half a control to see and none of it to pick from
  const box = await panel.boundingBox()
  expect(box, 'the panel has no box at all').not.toBeNull()
  expect(box === null ? Number.POSITIVE_INFINITY : box.x + box.width).toBeLessThanOrEqual(375)

  // AND: The page still does not scroll sideways — the other way to satisfy
  // the line above is to let the panel push the document wide, which trades
  // a clipped control for a page that slides under the reader's thumb
  const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(documentWidth).toBeLessThanOrEqual(375)

  // AND: Each preset reads on one line, never broken in two beside the calendar
  const presets = panel.locator('[data-date-range-preset]')
  await expect(presets).toHaveCount(3)
  for (const preset of await presets.all()) {
    const rect = await preset.boundingBox()
    expect(
      rect === null ? Number.POSITIVE_INFINITY : rect.height,
      'a preset label wrapped to a second line'
    ).toBeLessThan(34)
  }
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-DATE-RANGE-PICKER: date-range-picker', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-001: should print both ends of the period on the closed trigger',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A picker opening on a declared period, and one opening on nothing
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            value: SEPTEMBER,
            props: { 'data-testid': 'chosen' },
          },
          {
            type: 'date-range-picker',
            label: 'Window',
            name: 'window',
            placeholder: 'Pick a period',
            props: { 'data-testid': 'empty' },
          },
        ])
      )

      // WHEN: The page is opened and the pickers have mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')

      // THEN: The trigger names BOTH ends. A trigger showing only the start is
      // the failure a single-date picker would produce, and the one a reader
      // cannot detect without opening the panel
      const trigger = page.getByTestId('chosen').locator('[data-date-range-trigger]')
      await expect(trigger).toContainText('2026')
      const label = (await trigger.textContent()) ?? ''
      expect(label).toMatch(/1.*30|01.*30/s)

      // AND: With no period chosen, the placeholder stands in rather than an
      // invented default period
      await expect(page.getByTestId('empty').locator('[data-date-range-trigger]')).toHaveText(
        'Pick a period'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-002: should open two months by default and one when asked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One picker saying nothing about months, one asking for a single
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            value: SEPTEMBER,
            props: { 'data-testid': 'wide' },
          },
          {
            type: 'date-range-picker',
            label: 'Narrow',
            name: 'narrow',
            value: SEPTEMBER,
            months: 1,
            props: { 'data-testid': 'narrow' },
          },
        ])
      )

      // WHEN: Each panel is opened
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      await page.getByTestId('wide').locator('[data-date-range-trigger]').click()

      // THEN: Two calendars, because a period crossing a month boundary is the
      // common case and paging one calendar loses the selection between clicks
      await expect(
        page.getByTestId('wide').locator('[data-date-range-panel] [data-date-range-month]')
      ).toHaveCount(2)

      // WHEN: The narrow one is opened instead
      await page.keyboard.press('Escape')
      await page.getByTestId('narrow').locator('[data-date-range-trigger]').click()

      // THEN: One. Asserting both sides is what makes this a test of the key
      await expect(
        page.getByTestId('narrow').locator('[data-date-range-panel] [data-date-range-month]')
      ).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-003: should offer the declared presets, in order, and none when undeclared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One picker offering three presets, and one offering none
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            presets: ['this-month', 'today', 'last-7-days'],
            props: { 'data-testid': 'preset' },
          },
          {
            type: 'date-range-picker',
            label: 'Bounded',
            name: 'bounded',
            props: { 'data-testid': 'plain' },
          },
        ])
      )

      // WHEN: The preset-bearing panel is opened
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      await page.getByTestId('preset').locator('[data-date-range-trigger]').click()

      // THEN: Exactly the three declared, in the declared order — an engine
      // that offered its whole vocabulary would pass any "contains today" check
      const offered = await page
        .getByTestId('preset')
        .locator('[data-date-range-preset]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-date-range-preset')))
      expect(offered).toEqual(['this-month', 'today', 'last-7-days'])

      // WHEN: The other panel is opened
      await page.keyboard.press('Escape')
      await page.getByTestId('plain').locator('[data-date-range-trigger]').click()

      // THEN: No preset column at all — the right default over a bounded domain,
      // where "this quarter" may name a period with nothing in it
      await expect(page.getByTestId('plain').locator('[data-date-range-preset]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-004: should resolve a preset against the clock, not the config',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A picker offering the one preset whose answer has a checkable
      // shape whatever day it is run
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            presets: ['this-month'],
            props: { 'data-testid': 'period' },
          },
        ])
      )

      // WHEN: The reader picks "this month"
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      const picker = page.getByTestId('period')
      await picker.locator('[data-date-range-trigger]').click()
      await picker.locator('[data-date-range-preset="this-month"]').click()

      // THEN: The value is an interval whose ends fall in ONE month, starting on
      // its first day — the computation the config could not have written down.
      // Asserting the shape rather than two literals is what keeps this test
      // true on the first of next month
      const submitted = picker.locator('input[type="hidden"][name="period"]')
      await expect(submitted).toHaveValue(/^\d{4}-\d{2}-01\/\d{4}-\d{2}-\d{2}$/)
      const value = await submitted.inputValue()
      const [from = '', to = ''] = value.split('/')
      expect(from.slice(0, 7)).toBe(to.slice(0, 7))
      expect(Number.parseInt(to.slice(8), 10)).toBeGreaterThanOrEqual(28)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-005: should refuse days outside the declared bounds',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A picker bounded to the middle of one month
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            value: '2026-09-10/2026-09-20',
            minDate: '2026-09-05',
            maxDate: '2026-09-25',
            months: 1,
            props: { 'data-testid': 'period' },
          },
        ])
      )

      // WHEN: The panel is opened
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      const picker = page.getByTestId('period')
      await picker.locator('[data-date-range-trigger]').click()

      // THEN: A day before the minimum is unselectable, and one inside is not.
      // Asserting both is what separates a real bound from a stylesheet that
      // dims every cell
      await expect(picker.locator('[data-date-range-day="2026-09-02"]')).toHaveAttribute(
        'aria-disabled',
        'true'
      )
      await expect(picker.locator('[data-date-range-day="2026-09-28"]')).toHaveAttribute(
        'aria-disabled',
        'true'
      )
      await expect(picker.locator('[data-date-range-day="2026-09-12"]')).not.toHaveAttribute(
        'aria-disabled',
        'true'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-006: should submit the period as one ISO 8601 interval',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A picker under a declared field name
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            value: SEPTEMBER,
            props: { 'data-testid': 'period' },
          },
        ])
      )

      // WHEN: The page is opened and the picker has mounted
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      const picker = page.getByTestId('period')

      // THEN: One field, carrying both ends …
      await expect(picker.locator('input[type="hidden"][name="period"]')).toHaveValue(SEPTEMBER)

      // … and no second field beside it. A `periodFrom`/`periodTo` pair is the
      // design the schema refuses, and it would satisfy every other assertion
      // in this file
      await expect(picker.locator('input[name^="period"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-007: should fit its panel and its preset labels on a phone',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A phone-width viewport and a picker on the two-calendar default
      // WHEN: The panel is opened
      // THEN: The panel fits the viewport, the page does not scroll sideways, and each preset reads on one line
      //
      // The body lives in the helper above so the regression runs the same steps; the three lines
      // here are the summary the file's reader scans.
      await expectPanelFitsAPhone({ page, startServerWithSchema })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION: a reader picks a period from presets and a calendar',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a bounded picker with presets and two months', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'date-range-picker',
              label: 'Period',
              name: 'period',
              value: SEPTEMBER,
              presets: ['this-month', 'today'],
              props: { 'data-testid': 'period' },
            },
          ])
        )
        await page.goto('/kit')
        await waitForIslandReady(page, '[data-island="date-range-picker"]')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-001: both ends on the trigger', async () => {
        await expect(page.getByTestId('period').locator('[data-date-range-trigger]')).toContainText(
          '2026'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-006: one field, one interval', async () => {
        const picker = page.getByTestId('period')
        await expect(picker.locator('input[type="hidden"][name="period"]')).toHaveValue(SEPTEMBER)
        await expect(picker.locator('input[name^="period"]')).toHaveCount(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-002: two months open', async () => {
        await page.getByTestId('period').locator('[data-date-range-trigger]').click()
        await expect(
          page.getByTestId('period').locator('[data-date-range-panel] [data-date-range-month]')
        ).toHaveCount(2)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-003: the declared presets, in order', async () => {
        const offered = await page
          .getByTestId('period')
          .locator('[data-date-range-preset]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-date-range-preset')))
        expect(offered).toEqual(['this-month', 'today'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-004: the preset resolves against the clock', async () => {
        const picker = page.getByTestId('period')
        await picker.locator('[data-date-range-preset="this-month"]').click()
        await expect(picker.locator('input[type="hidden"][name="period"]')).toHaveValue(
          /^\d{4}-\d{2}-01\/\d{4}-\d{2}-\d{2}$/
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-005: days outside the bounds are unselectable', async () => {
        // LAST, and on its own boot. The picker driven above is deliberately
        // unbounded — adding bounds to it would make every earlier step assert
        // against a calendar half of which is disabled, which is a different
        // claim from the ones they are making.
        await startServerWithSchema(
          buildApp([
            {
              type: 'date-range-picker',
              label: 'Period',
              name: 'period',
              value: '2026-09-10/2026-09-20',
              minDate: '2026-09-05',
              maxDate: '2026-09-25',
              months: 1,
              props: { 'data-testid': 'bounded' },
            },
          ])
        )
        await page.goto('/kit')
        await waitForIslandReady(page, '[data-island="date-range-picker"]')
        const bounded = page.getByTestId('bounded')
        await bounded.locator('[data-date-range-trigger]').click()
        await expect(bounded.locator('[data-date-range-day="2026-09-02"]')).toHaveAttribute(
          'aria-disabled',
          'true'
        )
        await expect(bounded.locator('[data-date-range-day="2026-09-12"]')).not.toHaveAttribute(
          'aria-disabled',
          'true'
        )
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-2: the panel fits the phone it opened on — APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-007: the panel and its presets fit a phone', async () => {
          await expectPanelFitsAPhone({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-3: a reader dismisses the panel by looking elsewhere — APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-008: a click away shuts the panel', async () => {
          await startServerWithSchema(
            buildApp([
              { type: 'text', element: 'h1', props: { id: 'title' }, content: 'Reporting window' },
              { type: 'date-range-picker', label: 'Period', name: 'period', value: SEPTEMBER },
            ]),
            { freshDatabase: true }
          )
          await page.goto('/kit')
          const trigger = page.locator('button[data-date-range-trigger]').first()
          await trigger.click()
          await expect(page.getByRole('grid').first()).toBeVisible()
          await page.getByRole('heading', { name: 'Reporting window' }).click()
          await expect(page.getByRole('grid')).toHaveCount(0)
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-009: weekStartsOn 1 starts both months on Monday', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'date-range-picker',
              label: 'Payroll period',
              name: 'payroll',
              value: SEPTEMBER,
              weekStartsOn: 1,
              props: { 'data-testid': 'payroll' },
            },
            {
              type: 'date-range-picker',
              label: 'Holiday',
              name: 'holiday',
              value: SEPTEMBER,
              props: { 'data-testid': 'holiday' },
            },
          ]),
          { freshDatabase: true }
        )
        await page.goto('/kit')
        await waitForIslandReady(page, '[data-island="date-range-picker"]')
        for (const [testId, first] of [
          ['payroll', /monday/i],
          ['holiday', /sunday/i],
        ] as const) {
          await page.getByTestId(testId).locator('[data-date-range-trigger]').click()
          const grids = page.getByTestId(testId).getByRole('grid')
          await expect(grids).toHaveCount(2)
          for (const grid of await grids.all()) {
            await expect(grid.locator('thead th').first(), testId).toHaveAttribute(
              'aria-label',
              first
            )
          }
          await page.keyboard.press('Escape')
          await expect(grids).toHaveCount(0)
        }
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-010: a French page starts both months on Monday', async () => {
        await startServerWithSchema(
          {
            name: 'rapports',
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            },
            pages: [
              {
                name: 'Rapports',
                path: '/rapports',
                meta: { lang: 'fr-FR', title: 'Rapports', description: 'La période du rapport' },
                components: [
                  {
                    type: 'date-range-picker',
                    label: 'Période',
                    name: 'periode',
                    value: SEPTEMBER,
                    props: { 'data-testid': 'periode' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/rapports')
        await waitForIslandReady(page, '[data-island="date-range-picker"]')
        await page.getByTestId('periode').locator('[data-date-range-trigger]').click()
        const grids = page.getByTestId('periode').getByRole('grid')
        await expect(grids).toHaveCount(2)
        for (const grid of await grids.all()) {
          await expect(grid.locator('thead th').first()).toHaveAttribute('aria-label', /lundi/i)
        }
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011: Escape in a drawer closes the panel alone, then the drawer', async () => {
        await startServerWithSchema(
          {
            name: 'deal-desk',
            pages: [
              {
                id: '1',
                name: 'deal',
                path: '/deal',
                meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
                components: [
                  {
                    type: 'button',
                    props: {
                      id: 'open-dates-drawer',
                      label: 'Plan the deal',
                      interactions: { click: { modal: 'dates-drawer' } },
                    },
                  },
                  {
                    type: 'drawer',
                    props: { id: 'dates-drawer' },
                    title: 'Plan the deal',
                    description: 'When the deal should close.',
                    children: [
                      {
                        type: 'date-range-picker',
                        label: 'Reporting period',
                        name: 'period',
                        value: SEPTEMBER,
                        props: { 'data-testid': 'period' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/deal')
        await page.getByRole('button', { name: 'Plan the deal' }).click()
        const drawer = page.getByRole('dialog', { name: 'Plan the deal' })
        await expect(drawer).toBeVisible()
        await waitForIslandReady(page, '[data-island="date-range-picker"]')
        const trigger = drawer.getByTestId('period').locator('[data-date-range-trigger]')
        await trigger.click()
        await expect(page.getByRole('grid').first()).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('grid')).toHaveCount(0)
        await expect(drawer).toBeVisible()
        await expect(trigger).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
      })
    }
  )

  // ── A click outside the open panel closes it ─────────────────────────────
  //
  // The twin of `ADMIN-DESIGN-SYSTEM-165`.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-008: an open panel closes when the reader clicks away from it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A period field, and something else on the page to click on
      await startServerWithSchema(
        buildApp([
          { type: 'text', element: 'h1', props: { id: 'title' }, content: 'Reporting window' },
          {
            type: 'date-range-picker',
            label: 'Period',
            name: 'period',
            value: SEPTEMBER,
          },
        ])
      )
      await page.goto('/kit')
      const trigger = page.locator('button[data-date-range-trigger]').first()
      await expect(trigger).toBeVisible()

      // THE CONTROL FIRST: the panel opens and its own trigger shuts it, so
      // both states are observable before anything is claimed about a click
      // elsewhere. Without it, "it closed" is satisfied by one that never opened.
      await trigger.click()
      await expect(page.getByRole('grid').first()).toBeVisible()
      await trigger.click()
      await expect(
        page.getByRole('grid'),
        'the trigger did not shut its own panel — this probe reads nothing'
      ).toHaveCount(0)

      // WHEN: It is opened again and the reader clicks somewhere else entirely
      await trigger.click()
      await expect(page.getByRole('grid').first()).toBeVisible()
      await page.getByRole('heading', { name: 'Reporting window' }).click()

      // THEN: The panel is gone, the same way re-pressing the trigger ends it
      await expect(
        page.getByRole('grid'),
        'the range panel is still open after a click outside it'
      ).toHaveCount(0)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    }
  )

  // ── The first day of the week ────────────────────────────────────
  //
  // The panel draws the same day grid as a `calendar`, so its weeks start where the app, or failing
  // it the page language, says they do.

  test(
    "APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-009: weekStartsOn 1 starts both calendars of the panel on Monday, and a picker without it keeps the page language's Sunday",
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An American-English reporting page with two period pickers over
      // September and October: the payroll period, whose weeks start on Monday,
      // and a holiday period left to the page language
      await startServerWithSchema(
        buildApp([
          {
            type: 'date-range-picker',
            label: 'Payroll period',
            name: 'payroll',
            value: SEPTEMBER,
            weekStartsOn: 1,
            props: { 'data-testid': 'payroll' },
          },
          {
            type: 'date-range-picker',
            label: 'Holiday',
            name: 'holiday',
            value: SEPTEMBER,
            props: { 'data-testid': 'holiday' },
          },
        ])
      )
      await page.goto('/kit')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')

      for (const [testId, first] of [
        ['payroll', /monday/i],
        ['holiday', /sunday/i],
      ] as const) {
        // WHEN: The reader opens the panel
        await page.getByTestId(testId).locator('[data-date-range-trigger]').click()
        const grids = page.getByTestId(testId).getByRole('grid')
        await expect(grids).toHaveCount(2)

        // THEN: Both months start on the declared day, or on the page language's
        for (const grid of await grids.all()) {
          await expect(grid.locator('thead th').first(), testId).toHaveAttribute(
            'aria-label',
            first
          )
        }
        await page.keyboard.press('Escape')
        await expect(grids).toHaveCount(0)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-010: on a French page with no weekStartsOn, both calendars of the panel start on Monday',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A French reporting page with a period picker that says nothing
      // about the week
      await startServerWithSchema({
        name: 'rapports',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
        pages: [
          {
            name: 'Rapports',
            path: '/rapports',
            meta: { lang: 'fr-FR', title: 'Rapports', description: 'La période du rapport' },
            components: [
              {
                type: 'date-range-picker',
                label: 'Période',
                name: 'periode',
                value: SEPTEMBER,
                props: { 'data-testid': 'periode' },
              },
            ],
          },
        ],
      })
      await page.goto('/rapports')
      await waitForIslandReady(page, '[data-island="date-range-picker"]')

      // WHEN: The reader opens the panel
      await page.getByTestId('periode').locator('[data-date-range-trigger]').click()
      const grids = page.getByTestId('periode').getByRole('grid')
      await expect(grids).toHaveCount(2)

      // THEN: Both months start on Monday, as a French week does
      for (const grid of await grids.all()) {
        await expect(grid.locator('thead th').first()).toHaveAttribute('aria-label', /lundi/i)
      }
    }
  )

  // Escape closes the innermost open thing only, as the date picker does: a panel inside a drawer
  // closes and the drawer stays.
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011: inside a drawer, Escape closes the open panel alone and returns the focus to its trigger, and the next Escape closes the drawer',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A deal page whose « Plan the deal » drawer holds a reporting-period picker
      await startServerWithSchema({
        name: 'deal-desk',
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/deal',
            meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-dates-drawer',
                  label: 'Plan the deal',
                  interactions: { click: { modal: 'dates-drawer' } },
                },
              },
              {
                type: 'drawer',
                props: { id: 'dates-drawer' },
                title: 'Plan the deal',
                description: 'When the deal should close.',
                children: [
                  {
                    type: 'date-range-picker',
                    label: 'Reporting period',
                    name: 'period',
                    value: SEPTEMBER,
                    props: { 'data-testid': 'period' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/deal')
      await page.getByRole('button', { name: 'Plan the deal' }).click()
      const drawer = page.getByRole('dialog', { name: 'Plan the deal' })
      await expect(drawer).toBeVisible()
      await waitForIslandReady(page, '[data-island="date-range-picker"]')
      const trigger = drawer.getByTestId('period').locator('[data-date-range-trigger]')
      await trigger.click()
      await expect(page.getByRole('grid').first()).toBeVisible()

      // WHEN: The reader presses Escape with the panel open
      await page.keyboard.press('Escape')

      // THEN: The panel closes, the drawer stays, and the focus is back on the trigger
      await expect(page.getByRole('grid')).toHaveCount(0)
      await expect(drawer).toBeVisible()
      await expect(trigger).toBeFocused()

      // WHEN: The reader presses Escape again
      await page.keyboard.press('Escape')

      // THEN: The drawer closes
      await expect(drawer).toBeHidden()
    }
  )
})
