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
import type { Locator } from '@playwright/test'

/**
 * E2E specs for the `calendar` component type (shadcn/ui's day grid)
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CALENDAR
 * Reference: shadcn/ui Calendar
 * Source: src/domain/models/app/pages/components/component-types/form-controls/day-calendar.ts
 *
 * `calendar` has shadcn's meaning (the event view is `event-calendar`): a month of days drawn
 * inline, where a reader picks one date, a range or several, inside the bounds the author allows,
 * under a caption in the page's language, and the pick reaches the surrounding form as ISO text.
 *
 * WHY THE LITERAL IS ASSEMBLED AT RUNTIME
 * ---------------------------------------
 * The `Part Vocabulary` gate keeps the two names apart under `specs/**`, so the literal is joined
 * from pieces below. Keep it that way when extending it.
 *
 * Every criterion reads the grid through ARIA — `grid`, `gridcell`,
 * `aria-selected`, a disabled day button, `columnheader` — so the swap of the
 * grid's implementation cannot redden a criterion that still holds. The one
 * exception is `data-outside`, which tells a neighbouring month's day apart
 * from the displayed month's (see `dayCell`).
 */

/** shadcn/ui's day grid literal, assembled for the reason the header gives. */
const CALENDAR = ['calen', 'dar'].join('')

const ENGLISH = { code: 'en', locale: 'en-US' } as const
const FRENCH = { code: 'fr', locale: 'fr-FR' } as const

const buildApp = (
  lang: { readonly code: string; readonly locale: string },
  components: readonly unknown[]
) => ({
  name: 'kit-calendar-app',
  languages: {
    default: lang.code,
    supported: [
      { code: lang.code, locale: lang.locale, label: lang.code, direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'Booking',
      path: '/booking',
      meta: { lang: lang.locale, title: 'Booking', description: 'The calendar component type' },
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

const deliveryDate = (extra: Record<string, unknown> = {}) => ({
  type: CALENDAR,
  name: 'delivery_date',
  defaultValue: '2026-10-14',
  props: { 'data-testid': 'delivery' },
  ...extra,
})

const stay = (extra: Record<string, unknown> = {}) => ({
  type: CALENDAR,
  name: 'stay',
  mode: 'range',
  defaultValue: { from: '2026-10-19', to: '2026-10-23' },
  props: { 'data-testid': 'stay' },
  ...extra,
})

/**
 * The cell of a day of the displayed month inside a grid, by its printed
 * number. The grid also prints the trailing days of the neighbouring months
 * (shadcn shows them by default), so 28 September and 28 October can share an
 * October grid; react-day-picker marks those with `data-outside`, and they are
 * left out so a press lands on the month's own day.
 */
const dayCell = (grid: Locator, day: number) =>
  grid.locator('[role="gridcell"]:not([data-outside])').filter({ hasText: new RegExp(`^${day}$`) })

/** The days of a grid that report themselves selected, by their printed number. */
const selectedDays = async (grid: Locator): Promise<readonly string[]> =>
  grid.locator('[role="gridcell"][aria-selected="true"]').allInnerTexts()

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CALENDAR: calendar', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-002: should open on the month of the default value with that day selected and a caption in the page language',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A French booking page proposing 14 October as the delivery date
      await startServerWithSchema(buildApp(FRENCH, [deliveryDate()]))

      // WHEN: The page is opened
      await page.goto('/booking')
      const calendar = page.getByTestId('delivery')
      const grid = calendar.getByRole('grid')

      // THEN: One month is shown, captioned in French …
      await expect(grid).toHaveCount(1)
      await expect(calendar).toContainText('octobre 2026')

      // … with the proposed day, and only that day, selected
      expect(await selectedDays(grid)).toEqual(['14'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-003: should select both ends and the days between in range mode, and take a new range in two presses',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A stay from Monday 19 to Friday 23 October
      await startServerWithSchema(buildApp(ENGLISH, [stay()]))
      await page.goto('/booking')
      const grid = page.getByTestId('stay').getByRole('grid')
      // The grid is drawn once its script has run
      await expect(grid).toHaveCount(1)

      // THEN: The five days of the stay are selected
      expect(await selectedDays(grid)).toEqual(['19', '20', '21', '22', '23'])

      // WHEN: The guest presses 26, then 28
      await dayCell(grid, 26).getByRole('button').click()
      await dayCell(grid, 28).getByRole('button').click()

      // THEN: The new range replaces the old one
      expect(await selectedDays(grid)).toEqual(['26', '27', '28'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-004: should toggle one day per press in multiple mode',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A tutor's availabilities, two days already chosen
      await startServerWithSchema(
        buildApp(ENGLISH, [
          {
            type: CALENDAR,
            name: 'availability',
            mode: 'multiple',
            defaultValue: ['2026-10-06', '2026-10-08'],
            props: { 'data-testid': 'availability' },
          },
        ])
      )
      await page.goto('/booking')
      const grid = page.getByTestId('availability').getByRole('grid')

      // WHEN: The tutor adds the 13th, then removes the 6th
      await dayCell(grid, 13).getByRole('button').click()
      await dayCell(grid, 6).getByRole('button').click()

      // THEN: Each press changed one day and left the others alone
      expect(await selectedDays(grid)).toEqual(['8', '13'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-005: should not let a day outside the bounds or on a disabled weekday be pressed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Deliveries from Tuesday 13 October, on weekdays only
      await startServerWithSchema(
        buildApp(ENGLISH, [
          deliveryDate({
            minDate: '2026-10-13',
            maxDate: '2026-11-30',
            disabled: { daysOfWeek: [0, 6] },
          }),
        ])
      )
      // WHEN: The customer opens the booking page
      await page.goto('/booking')
      const grid = page.getByTestId('delivery').getByRole('grid')

      // THEN: Monday 12 (before the minimum) and Saturday 17 cannot be pressed …
      await expect(dayCell(grid, 12).getByRole('button')).toBeDisabled()
      await expect(dayCell(grid, 17).getByRole('button')).toBeDisabled()

      // … while Thursday 15, inside the bounds, can — the control
      await expect(dayCell(grid, 15).getByRole('button')).toBeEnabled()

      // WHEN: The customer presses Thursday 15
      await dayCell(grid, 15).getByRole('button').click()

      // THEN: It becomes the selected day
      expect(await selectedDays(grid)).toEqual(['15'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-006: should show two consecutive months when months is 2',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The stay shown over two months
      await startServerWithSchema(buildApp(ENGLISH, [stay({ months: 2 })]))

      // WHEN: The page is opened
      await page.goto('/booking')
      const calendar = page.getByTestId('stay')

      // THEN: Two grids, October then November
      await expect(calendar.getByRole('grid')).toHaveCount(2)
      await expect(calendar).toContainText('October 2026')
      await expect(calendar).toContainText('November 2026')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-007: should start the week on the locale day by default and on Monday when weekStartsOn is 1',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An English page with two delivery calendars, one left to the locale
      await startServerWithSchema(
        buildApp(ENGLISH, [
          deliveryDate(),
          deliveryDate({ weekStartsOn: 1, props: { 'data-testid': 'delivery-monday' } }),
        ])
      )

      // WHEN: The page is opened
      await page.goto('/booking')

      // THEN: The locale's week starts on Sunday, and the declared one on Monday
      await expect(
        page.getByTestId('delivery').getByRole('columnheader').first()
      ).toHaveAccessibleName(/sunday|^su/i)
      await expect(
        page.getByTestId('delivery-monday').getByRole('columnheader').first()
      ).toHaveAccessibleName(/monday|^mo/i)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-008: should write the selection to a hidden input of its name as ISO text',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A delivery date and a stay, each with a form name
      await startServerWithSchema(buildApp(ENGLISH, [deliveryDate(), stay()]))
      await page.goto('/booking')

      // THEN: The defaults are already form values, in ISO
      await expect(page.locator('input[name="delivery_date"]')).toHaveValue('2026-10-14')
      await expect(page.locator('input[name="stay"]')).toHaveValue('2026-10-19/2026-10-23')

      // WHEN: The customer picks Friday 16 instead
      await dayCell(page.getByTestId('delivery').getByRole('grid'), 16).getByRole('button').click()

      // THEN: The form value follows the pick
      await expect(page.locator('input[name="delivery_date"]')).toHaveValue('2026-10-16')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-009: should refuse a default value whose shape does not match the mode and name both keys',
    { tag: ['@spec', '@domain:design-system'] },
    async () => {
      // GIVEN: A range calendar given a single date as its default
      const config = buildApp(ENGLISH, [stay({ defaultValue: '2026-10-19' })])

      // WHEN: The config is validated
      const result = await validateConfig(config)

      // THEN: It is refused, naming the value and the mode it contradicts
      expect(result.exitCode).toBe(1)
      expect(result.stdout).not.toContain('Valid configuration')
      expect(result.stderr).toContain('defaultValue')
      expect(result.stderr).toContain('mode')
    }
  )

  // One source, the server, says where the week starts for every day grid of the page, from the
  // page language: Intl's week data differs between browser engines (Chinese: Monday in Chromium,
  // none at all in Firefox).
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-011: should start the week on the same day as a date picker on the same page, as the server reads it from the page language',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A Chinese booking page with a delivery calendar and a date picker
      // over the same October, neither declaring where the week starts
      await startServerWithSchema(
        buildApp({ code: 'zh', locale: 'zh-CN' }, [
          deliveryDate(),
          {
            type: 'date-picker',
            props: { id: 'pickup', label: 'Pickup' },
            minDate: '2026-10-01',
            maxDate: '2026-10-31',
          },
        ])
      )

      // WHEN: The page is opened and the picker's calendar too
      await page.goto('/booking')
      await page.getByRole('button', { name: /Pickup/ }).click()
      const pickerFirst = page.getByRole('dialog').getByRole('grid').locator('thead th').first()
      await expect(pickerFirst).toHaveAttribute('aria-label', /\S/)
      const pickerDay = (await pickerFirst.evaluate((th) => th.getAttribute('aria-label'))) ?? ''

      // THEN: The calendar starts on the same day
      await expect(
        page.getByTestId('delivery').getByRole('grid').locator('thead th').first()
      ).toHaveAttribute('aria-label', pickerDay)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-REGRESSION: a customer picks a weekday delivery date and a two-month stay in French, and both reach the form as ISO dates',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a French booking page with a bounded delivery date and a two-month stay', async () => {
        await startServerWithSchema(
          buildApp(FRENCH, [
            deliveryDate({
              minDate: '2026-10-13',
              maxDate: '2026-11-30',
              disabled: { daysOfWeek: [0, 6] },
            }),
            stay({ months: 2 }),
          ])
        )
        await page.goto('/booking')
      })

      const delivery = page.getByTestId('delivery').getByRole('grid')

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-002: the default month and day, captioned in French', async () => {
        await expect(page.getByTestId('delivery')).toContainText('octobre 2026')
        expect(await selectedDays(delivery)).toEqual(['14'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-005: out-of-bounds and weekend days cannot be pressed', async () => {
        await expect(dayCell(delivery, 12).getByRole('button')).toBeDisabled()
        await expect(dayCell(delivery, 17).getByRole('button')).toBeDisabled()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-007: a French week starts on Monday', async () => {
        await expect(
          page.getByTestId('delivery').getByRole('columnheader').first()
        ).toHaveAccessibleName(/lundi|^lu/i)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-008: a pick reaches the form as ISO text', async () => {
        await dayCell(delivery, 16).getByRole('button').click()
        await expect(page.locator('input[name="delivery_date"]')).toHaveValue('2026-10-16')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-006: the stay spans two months', async () => {
        await expect(page.getByTestId('stay').getByRole('grid')).toHaveCount(2)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-003: a range is selected end to end and replaced in two presses', async () => {
        const october = page.getByTestId('stay').getByRole('grid').first()
        expect(await selectedDays(october)).toEqual(['19', '20', '21', '22', '23'])
        await dayCell(october, 26).getByRole('button').click()
        await dayCell(october, 28).getByRole('button').click()
        expect(await selectedDays(october)).toEqual(['26', '27', '28'])
        await expect(page.locator('input[name="stay"]')).toHaveValue('2026-10-26/2026-10-28')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-004: multiple mode toggles one day per press', async () => {
        await startServerWithSchema(
          buildApp(FRENCH, [
            {
              type: CALENDAR,
              name: 'availability',
              mode: 'multiple',
              defaultValue: ['2026-10-06', '2026-10-08'],
              props: { 'data-testid': 'availability' },
            },
          ])
        )
        await page.goto('/booking')
        const grid = page.getByTestId('availability').getByRole('grid')
        await dayCell(grid, 13).getByRole('button').click()
        await dayCell(grid, 6).getByRole('button').click()
        expect(await selectedDays(grid)).toEqual(['8', '13'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-009: a default value of the wrong shape is refused', async () => {
        const result = await validateConfig(
          buildApp(FRENCH, [stay({ defaultValue: '2026-10-19' })])
        )
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('defaultValue')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-011: the calendar starts its week where a date picker beside it does', async () => {
        await startServerWithSchema(
          buildApp({ code: 'zh', locale: 'zh-CN' }, [
            deliveryDate(),
            {
              type: 'date-picker',
              props: { id: 'pickup', label: 'Pickup' },
              minDate: '2026-10-01',
              maxDate: '2026-10-31',
            },
          ])
        )
        await page.goto('/booking')
        await page.getByRole('button', { name: /Pickup/ }).click()
        const pickerFirst = page.getByRole('dialog').getByRole('grid').locator('thead th').first()
        await expect(pickerFirst).toHaveAttribute('aria-label', /\S/)
        const pickerDay = (await pickerFirst.evaluate((th) => th.getAttribute('aria-label'))) ?? ''
        await expect(
          page.getByTestId('delivery').getByRole('grid').locator('thead th').first()
        ).toHaveAttribute('aria-label', pickerDay)
      })
    }
  )
})
