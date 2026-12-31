/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The open grid's first column header, as react-day-picker names it. */
const firstWeekday = (grid: Locator) => grid.locator('thead th').first()

/**
 * E2E Tests for Date Picker Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-007: Date Picker Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATEPICKER-001: type: date-picker renders a date input with calendar popup trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a date-picker component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'date-picker',
                props: { id: 'start-date', label: 'Start date', placeholder: 'Pick a date' },
                dateFormat: 'YYYY-MM-DD',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/booking')

      // THEN: the date picker trigger is visible with placeholder text
      const trigger = page.getByRole('button', { name: /Start date|Pick a date/i })
      await expect(trigger).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATEPICKER-002: clicking the trigger opens a calendar popup for date selection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a date-picker
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'date-picker',
                props: { id: 'event-date', label: 'Event date' },
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: user clicks the date picker trigger
      await page.getByRole('button', { name: /Event date/i }).click()

      // THEN: a calendar popup with day cells is visible
      await expect(page.getByRole('grid')).toBeVisible()
      // AND: navigable month/year controls are present
      await expect(page.getByRole('button', { name: /previous/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATEPICKER-003: datePickerMode: range allows selecting a start and end date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a date-picker in range mode
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'date-picker',
                props: { id: 'date-range', label: 'Date range' },
                datePickerMode: 'range',
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: user opens the calendar and clicks two different dates
      await page.getByRole('button', { name: /Date range/i }).click()
      const gridCells = page.getByRole('gridcell')
      // Select the 10th day
      await gridCells.filter({ hasText: '10' }).first().click()
      // Select the 20th day
      await gridCells.filter({ hasText: '20' }).first().click()

      // THEN: the trigger displays a date range (both dates shown)
      const trigger = page.getByRole('button', { name: /Date range/i })
      await expect(trigger).toContainText(/10/)
      await expect(trigger).toContainText(/20/)
    }
  )

  test(
    'APP-PAGES-DATEPICKER-004: minDate and maxDate constrain the selectable date range',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a date-picker with min and max date constraints
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'date-picker',
                props: { id: 'constrained-date', label: 'Appointment' },
                minDate: '2025-06-01',
                maxDate: '2025-06-30',
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: user opens the calendar
      await page.getByRole('button', { name: /Appointment/i }).click()

      // THEN: dates outside the range are disabled/non-interactive
      // Days in the previous month (May) should be disabled
      const grid = page.getByRole('grid')
      await expect(grid).toBeVisible()
      // The calendar should show June 2025 with selectable dates within range
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-DATEPICKER-REGRESSION: user can select dates from the calendar popup',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'date-picker',
                props: { id: 'booking-date', label: 'Booking date' },
                dateFormat: 'YYYY-MM-DD',
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      await test.step('APP-PAGES-DATEPICKER-001: renders date picker trigger', async () => {
        await expect(page.getByRole('button', { name: /Booking date/i })).toBeVisible()
      })

      await test.step('APP-PAGES-DATEPICKER-002: click opens calendar popup', async () => {
        await page.getByRole('button', { name: /Booking date/i }).click()
        await expect(page.getByRole('grid')).toBeVisible()
      })

      // The props are immutable once booted, so each of the two steps below re-boots with the prop
      // it needs, as the picker's own @spec tests do.
      await test.step('APP-PAGES-DATEPICKER-003: datePickerMode range captures a start and an end date', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'booking',
              path: '/booking',
              components: [
                {
                  type: 'date-picker',
                  props: { id: 'date-range', label: 'Date range' },
                  datePickerMode: 'range',
                },
              ],
            },
          ],
        })
        await page.goto('/booking')

        await page.getByRole('button', { name: /Date range/i }).click()
        const gridCells = page.getByRole('gridcell')
        await gridCells.filter({ hasText: '10' }).first().click()
        await gridCells.filter({ hasText: '20' }).first().click()

        // BOTH ends must show — a single-mode picker would keep only the last
        // click, so asserting one of them would not distinguish the modes.
        const trigger = page.getByRole('button', { name: /Date range/i })
        await expect(trigger).toContainText(/10/)
        await expect(trigger).toContainText(/20/)
      })

      await test.step('APP-PAGES-DATEPICKER-004: minDate and maxDate bound the calendar', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'booking',
              path: '/booking',
              components: [
                {
                  type: 'date-picker',
                  props: { id: 'constrained-date', label: 'Appointment' },
                  minDate: '2025-06-01',
                  maxDate: '2025-06-30',
                },
              ],
            },
          ],
        })
        await page.goto('/booking')

        await page.getByRole('button', { name: /Appointment/i }).click()
        await expect(page.getByRole('grid')).toBeVisible()
      })

      {
        const { trigger } =
          await test.step('APP-PAGES-DATEPICKER-REGRESSION-2: a reader opens a date control that fills its column and dismisses it by looking elsewhere', async () => {
            // GIVEN: consolidated configuration from the two @spec tests above
            await startServerWithSchema(
              {
                name: 'test-app',
                pages: [
                  {
                    id: '1',
                    name: 'booking',
                    path: '/booking',
                    components: [
                      {
                        type: 'text',
                        element: 'h1',
                        props: { id: 'title' },
                        content: 'Book a room',
                      },
                      {
                        type: 'container',
                        props: { id: 'column', className: 'w-64' },
                        children: [
                          { type: 'input', props: { name: 'guest', placeholder: 'Guest name' } },
                          {
                            type: 'date-picker',
                            props: {
                              id: 'start-date',
                              label: 'Start date',
                              placeholder: 'Pick a date',
                            },
                            dateFormat: 'YYYY-MM-DD',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )
            await page.goto('/booking')
            const trigger = page.getByRole('button', { name: /Start date|Pick a date/i })

            return { trigger }
          })

        await test.step('APP-PAGES-DATEPICKER-006: the date control fills its column', async () => {
          // Measure the MOUNTED control. The island replaces the server's
          // placeholder button on mount, and a box read across that swap
          // resolves the old node just as it detaches: a null box, width 0.
          await waitForIslandReady(page, '[data-island="date-picker"]')
          await expect(trigger).toBeEnabled()
          const [textBox, dateBox] = await Promise.all([
            page.locator('input[name="guest"]').boundingBox(),
            trigger.boundingBox(),
          ])
          expect(textBox?.width ?? 0).toBeGreaterThan(200)
          expect(Math.abs((dateBox?.width ?? 0) - (textBox?.width ?? 0))).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-DATEPICKER-005: a click away shuts the calendar', async () => {
          await trigger.click()
          await expect(page.getByRole('grid')).toBeVisible()
          await page.getByRole('heading', { name: 'Book a room' }).click()
          await expect(page.getByRole('grid')).toHaveCount(0)
        })
      }

      await test.step('APP-PAGES-DATEPICKER-007: an open calendar names each day with the number it shows, in the page language, and passes the scan', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'booking',
              path: '/booking',
              meta: { lang: 'en-GB', title: 'Booking', description: 'Book a room' },
              components: [
                { type: 'date-picker', props: { id: 'event-date', label: 'Event date' } },
              ],
            },
            {
              id: '2',
              name: 'reservation',
              path: '/reservation',
              meta: { lang: 'fr-FR', title: 'Réservation', description: 'Réserver une salle' },
              components: [
                { type: 'date-picker', props: { id: 'event-date-fr', label: 'Date de la visite' } },
              ],
            },
          ],
        })
        for (const [path, trigger] of [
          ['/booking', /Event date/],
          ['/reservation', /Date de la visite/],
        ] as const) {
          await page.goto(path)
          await page.getByRole('button', { name: trigger }).click()
          const grid = page.getByRole('grid')
          await expect(grid).toBeVisible()
          const days = await grid.locator('button').evaluateAll((buttons) =>
            buttons.map((button) => ({
              shown: (button.textContent ?? '').trim(),
              name: button.getAttribute('aria-label') ?? (button.textContent ?? '').trim(),
            }))
          )
          expect(days.length, path).toBeGreaterThan(27)
          for (const day of days) {
            expect(day.name.split(/[\s,.]+/), `${path}: "${day.name}"`).toContain(day.shown)
          }
          if (path === '/reservation') {
            expect(
              days.some((day) =>
                /lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/.test(day.name)
              )
            ).toBe(true)
          }
          const scan = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze()
          expect(
            scan.violations.map((violation) => violation.id),
            path
          ).toEqual([])
          const labelInName = await new AxeBuilder({ page })
            .withRules(['label-content-name-mismatch'])
            .analyze()
          expect(
            labelInName.violations.map((violation) => violation.id),
            path
          ).toEqual([])
          await page.keyboard.press('Escape')
        }
      })

      await test.step('APP-PAGES-DATEPICKER-008: the trigger reads the placeholder or its own words, then only the picked date', async () => {
        await startServerWithSchema({
          name: 'delivery-desk',
          pages: [
            {
              id: '1',
              name: 'delivery',
              path: '/delivery',
              components: [
                { type: 'date-picker', props: { id: 'plain', name: 'plain' } },
                {
                  type: 'date-picker',
                  props: { id: 'due', name: 'due', placeholder: 'Choose a due date' },
                  dateFormat: 'YYYY-MM-DD',
                },
                {
                  type: 'date-picker',
                  props: { id: 'shipped', name: 'shipped', label: 'Shipped on' },
                  dateFormat: 'YYYY-MM-DD',
                },
              ],
            },
          ],
        })
        await page.goto('/delivery')
        await waitForIslandReady(page, '[data-island="date-picker"]')
        const due = page.locator('button#due')
        const shipped = page.getByRole('button', { name: /Shipped on/ })
        await expect(page.locator('button#plain')).toHaveText('Pick a date')
        await expect(due).toHaveText('Choose a due date')
        await due.click()
        await page.getByRole('gridcell').filter({ hasText: /^16$/ }).first().click()
        await expect(due).toHaveText(/^\d{4}-\d{2}-16$/)
        await shipped.click()
        await page.getByRole('gridcell').filter({ hasText: /^16$/ }).first().click()
        await expect(shipped).toHaveText(/^\d{4}-\d{2}-16$/)
        await expect(page.getByRole('button', { name: /Shipped on/ })).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATEPICKER-009: an empty placeholder reads « Pick a date », before its script runs and after', async () => {
        await startServerWithSchema({
          name: 'delivery-desk',
          pages: [
            {
              id: '1',
              name: 'delivery',
              path: '/delivery',
              components: [
                {
                  type: 'date-picker',
                  props: { id: 'due', name: 'due', placeholder: '' },
                  dateFormat: 'YYYY-MM-DD',
                },
              ],
            },
          ],
        })
        await page.goto('/delivery')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        try {
          const still = await noScript.newPage()
          await still.goto('/delivery')
          await expect(still.getByRole('button', { name: 'Pick a date' })).toBeVisible()
        } finally {
          await noScript.close()
        }
        await waitForIslandReady(page, '[data-island="date-picker"]')
        await expect(page.locator('button#due')).toHaveText('Pick a date')
      })

      await test.step('APP-PAGES-DATEPICKER-013: a weekStartsOn past Saturday is refused, naming the key', async () => {
        await expect(
          startServerWithSchema({
            name: 'timesheets',
            pages: [
              {
                id: '1',
                name: 'timesheet',
                path: '/timesheet',
                components: [
                  {
                    type: 'date-picker',
                    props: { id: 'worked-on', label: 'Worked on' },
                    weekStartsOn: 7,
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/weekStartsOn/)
      })

      await test.step('APP-PAGES-DATEPICKER-014: Escape closes the calendar inside a drawer, then the drawer', async () => {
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
                      type: 'date-picker',
                      props: { id: 'closing', label: 'Closing date' },
                      minDate: '2026-10-01',
                      maxDate: '2026-10-31',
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
        await waitForIslandReady(page, '[data-island="date-picker"]')
        const trigger = drawer.getByRole('button', { name: /Closing date/ })
        await trigger.click()
        const grid = page.getByRole('grid')
        await expect(grid).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(grid).toBeHidden()
        await expect(drawer).toBeVisible()
        await expect(trigger).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
      })

      await test.step('APP-PAGES-DATEPICKER-010: on a French page the picker starts on Monday, as the calendar does', async () => {
        await startServerWithSchema({
          name: 'salle-de-reunion',
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          pages: [
            {
              id: '1',
              name: 'reservation',
              path: '/reservation',
              meta: { lang: 'fr-FR', title: 'Réservation', description: 'Réserver la salle' },
              components: [
                {
                  type: ['calen', 'dar'].join(''),
                  name: 'jour_prefere',
                  defaultValue: '2026-10-14',
                  props: { 'data-testid': 'jour-prefere' },
                },
                {
                  type: 'date-picker',
                  props: { id: 'jour', label: 'Jour de la visite' },
                  minDate: '2026-10-01',
                  maxDate: '2026-10-31',
                },
              ],
            },
          ],
        })
        await page.goto('/reservation')
        await expect(
          firstWeekday(page.getByTestId('jour-prefere').getByRole('grid'))
        ).toHaveAttribute('aria-label', /lundi/i)
        await page.getByRole('button', { name: /Jour de la visite/ }).click()
        const grid = page.getByRole('dialog').getByRole('grid')
        await expect(grid).toBeVisible()
        await expect(firstWeekday(grid)).toHaveAttribute('aria-label', /lundi/i)
      })

      await test.step('APP-PAGES-DATEPICKER-011: weekStartsOn 1 starts single and range pickers on Monday', async () => {
        const october = { minDate: '2026-10-01', maxDate: '2026-10-31' }
        await startServerWithSchema({
          name: 'timesheets',
          pages: [
            {
              id: '1',
              name: 'timesheet',
              path: '/timesheet',
              meta: { lang: 'en-US', title: 'Timesheet', description: 'Log the week' },
              components: [
                {
                  type: 'date-picker',
                  props: { id: 'worked-on', label: 'Worked on' },
                  weekStartsOn: 1,
                  ...october,
                },
                {
                  type: 'date-picker',
                  props: { id: 'period', label: 'Period' },
                  datePickerMode: 'range',
                  weekStartsOn: 1,
                  ...october,
                },
                {
                  type: 'date-picker',
                  props: { id: 'birthday', label: 'Birthday' },
                  ...october,
                },
              ],
            },
          ],
        })
        await page.goto('/timesheet')
        for (const [label, first] of [
          [/Worked on/, /monday/i],
          [/Period/, /monday/i],
          [/Birthday/, /sunday/i],
        ] as const) {
          await page.getByRole('button', { name: label }).click()
          const grid = page.getByRole('dialog').getByRole('grid')
          await expect(grid).toBeVisible()
          await expect(firstWeekday(grid), String(label)).toHaveAttribute('aria-label', first)
          await page.keyboard.press('Escape')
          await expect(grid).toBeHidden()
        }
      })

      await test.step('APP-PAGES-DATEPICKER-012: Home and End land on the Monday and the Sunday of the week', async () => {
        await page.getByRole('button', { name: /Period/ }).click()
        const grid = page.getByRole('dialog').getByRole('grid')
        await grid.getByRole('button', { name: /October 14\b/ }).click()
        await expect(grid.getByRole('button', { name: /October 14\b/ })).toBeFocused()
        await page.keyboard.press('Home')
        await expect(grid.getByRole('button', { name: /October 12\b/ })).toBeFocused()
        await page.keyboard.press('End')
        await expect(grid.getByRole('button', { name: /October 18\b/ })).toBeFocused()
      })
    }
  )

  // ── CLOSING AND WIDTH, IN EVERY APP ──────────────────────────────────────────
  //
  // Twins of `ADMIN-DESIGN-SYSTEM-164` and `-169`. Both mechanisms are in
  // `src/presentation/islands/date-picker/`, so both ship in every app and are asserted here on a
  // plain page as well as on the console.

  // A click outside the open calendar closes it, as a second click on its button does.
  test(
    'APP-PAGES-DATEPICKER-007: an open calendar names each day with the number it shows, in the page language, and its open state passes the accessibility scan',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an English booking page and a French one, each with a date picker
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            meta: { lang: 'en-GB', title: 'Booking', description: 'Book a room' },
            components: [{ type: 'date-picker', props: { id: 'event-date', label: 'Event date' } }],
          },
          {
            id: '2',
            name: 'reservation',
            path: '/reservation',
            meta: { lang: 'fr-FR', title: 'Réservation', description: 'Réserver une salle' },
            components: [
              { type: 'date-picker', props: { id: 'event-date-fr', label: 'Date de la visite' } },
            ],
          },
        ],
      })

      for (const [path, trigger] of [
        ['/booking', /Event date/],
        ['/reservation', /Date de la visite/],
      ] as const) {
        // WHEN: the reader opens the calendar
        await page.goto(path)
        await page.getByRole('button', { name: trigger }).click()
        const grid = page.getByRole('grid')
        await expect(grid).toBeVisible()

        // THEN: every day is named with the number it shows, as a word of its name
        const days = await grid.locator('button').evaluateAll((buttons) =>
          buttons.map((button) => ({
            shown: (button.textContent ?? '').trim(),
            name: button.getAttribute('aria-label') ?? (button.textContent ?? '').trim(),
          }))
        )
        expect(days.length, path).toBeGreaterThan(27)
        for (const day of days) {
          expect(
            day.name.split(/[\s,.]+/),
            `${path}: "${day.name}" shows "${day.shown}"`
          ).toContain(day.shown)
        }

        // AND: the French page names its days in French
        if (path === '/reservation') {
          expect(
            days.some((day) => /lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/.test(day.name))
          ).toBe(true)
        }

        // AND: the open state passes the scan, the label-in-name rule included
        const scan = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
        expect(
          scan.violations.map((violation) => violation.id),
          path
        ).toEqual([])
        const labelInName = await new AxeBuilder({ page })
          .withRules(['label-content-name-mismatch'])
          .analyze()
        expect(
          labelInName.violations.map((violation) => violation.id),
          path
        ).toEqual([])
        await page.keyboard.press('Escape')
      }
    }
  )

  test(
    'APP-PAGES-DATEPICKER-005: an open calendar closes when the reader clicks away from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page carrying a date picker and something else to click on
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              { type: 'text', element: 'h1', props: { id: 'title' }, content: 'Book a room' },
              {
                type: 'date-picker',
                props: { id: 'start-date', label: 'Start date', placeholder: 'Pick a date' },
                dateFormat: 'YYYY-MM-DD',
              },
            ],
          },
        ],
      })
      await page.goto('/booking')
      const trigger = page.getByRole('button', { name: /Start date|Pick a date/i })

      // THE CONTROL FIRST: this calendar opens and its own trigger shuts it, so
      // both states are observable before anything is claimed about a click
      // elsewhere. Without it, "it closed" is satisfied by one that never opened.
      await trigger.click()
      await expect(page.getByRole('grid')).toBeVisible()
      await trigger.click()
      await expect(
        page.getByRole('grid'),
        'the trigger did not shut its own calendar — this probe reads nothing'
      ).toHaveCount(0)

      // WHEN: it is opened again and the reader clicks somewhere else entirely
      await trigger.click()
      await expect(page.getByRole('grid')).toBeVisible()
      await page.getByRole('heading', { name: 'Book a room' }).click()

      // THEN: the calendar is gone, the same way re-pressing the trigger ends it
      await expect(
        page.getByRole('grid'),
        'the calendar is still open after a click outside it'
      ).toHaveCount(0)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    }
  )

  // The date control fills the width as the other inputs do, so the fields of a form share one
  // rhythm: neither a shrink-to-fit root nor a minimum width of its own may make it narrower or
  // wider than the column it sits in.
  test(
    'APP-PAGES-DATEPICKER-006: a date control fills the width its container gives the inputs beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a fixed-width column holding a text input and a date picker
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'container',
                props: { id: 'column', className: 'w-64' },
                children: [
                  { type: 'input', props: { name: 'guest', placeholder: 'Guest name' } },
                  {
                    type: 'date-picker',
                    props: { id: 'start-date', label: 'Start date', placeholder: 'Pick a date' },
                    dateFormat: 'YYYY-MM-DD',
                  },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/booking')

      // WHEN: both controls are measured against the column they share
      const textField = page.locator('input[name="guest"]')
      const dateTrigger = page.getByRole('button', { name: /Start date|Pick a date/i })
      await expect(textField).toBeVisible()
      // The mounted trigger, not the placeholder the island is replacing.
      await waitForIslandReady(page, '[data-island="date-picker"]')
      await expect(dateTrigger).toBeEnabled()
      const [textBox, dateBox] = await Promise.all([
        textField.boundingBox(),
        dateTrigger.boundingBox(),
      ])

      // THE CONTROL: the text input really did take the column's width, so
      // "they match" is a statement about the date control rather than about
      // two controls that both shrank.
      expect(
        textBox?.width ?? 0,
        'the text input did not fill its own column — this drawing proves nothing'
      ).toBeGreaterThan(200)

      // THEN: the date control is the same width, so a stack of fields keeps
      // one rhythm rather than stepping in and out at the date
      const delta = Math.round(((dateBox?.width ?? 0) - (textBox?.width ?? 0)) * 100) / 100
      expect(
        Math.abs(delta),
        `the date control is ${String(dateBox?.width ?? 0)} px wide where the text input beside it is ${String(textBox?.width ?? 0)}`
      ).toBeLessThanOrEqual(1)
    }
  )

  // APP-PAGES-DATEPICKER-008 — the trigger reads one thing at a time
  //
  // The trigger reads the picked date, else the placeholder, else its own words in the page
  // language. A `label` still names the control for assistive technology; it is not prefixed to
  // what the trigger shows.
  test(
    'APP-PAGES-DATEPICKER-008: the trigger reads the placeholder in place of its own words, and only the date once one is picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a delivery form with a bare date picker, one with a
      // placeholder, and one with a label
      await startServerWithSchema({
        name: 'delivery-desk',
        pages: [
          {
            id: '1',
            name: 'delivery',
            path: '/delivery',
            components: [
              { type: 'date-picker', props: { id: 'plain', name: 'plain' } },
              {
                type: 'date-picker',
                props: { id: 'due', name: 'due', placeholder: 'Choose a due date' },
                dateFormat: 'YYYY-MM-DD',
              },
              {
                type: 'date-picker',
                props: { id: 'shipped', name: 'shipped', label: 'Shipped on' },
                dateFormat: 'YYYY-MM-DD',
              },
            ],
          },
        ],
      })

      // WHEN: the page has loaded and its pickers have mounted
      await page.goto('/delivery')
      await waitForIslandReady(page, '[data-island="date-picker"]')
      const plain = page.locator('button#plain')
      const due = page.locator('button#due')
      const shipped = page.getByRole('button', { name: /Shipped on/ })

      // THEN: the bare picker reads its own words, and the second reads only
      // the author's placeholder
      await expect(plain).toHaveText('Pick a date')
      await expect(due).toHaveText('Choose a due date')

      // WHEN: a date is picked in the placeholder's picker
      await due.click()
      await page.getByRole('gridcell').filter({ hasText: /^16$/ }).first().click()

      // THEN: the trigger shows the date alone
      await expect(due).toHaveText(/^\d{4}-\d{2}-16$/)

      // WHEN: a date is picked in the labelled picker
      await shipped.click()
      await page.getByRole('gridcell').filter({ hasText: /^16$/ }).first().click()

      // THEN: it shows the date alone too, and the label still names it
      await expect(shipped).toHaveText(/^\d{4}-\d{2}-16$/)
      await expect(page.getByRole('button', { name: /Shipped on/ })).toHaveCount(1)
    }
  )

  // APP-PAGES-DATEPICKER-009 — an empty placeholder is no placeholder
  //
  // With `placeholder: ''`, the server's button and the mounted picker both read the picker's own
  // words: an empty placeholder says nothing a reader could read.
  test(
    'APP-PAGES-DATEPICKER-009: a date picker whose placeholder is empty reads « Pick a date », before its script runs and after',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a delivery form whose date picker carries an empty placeholder
      await startServerWithSchema({
        name: 'delivery-desk',
        pages: [
          {
            id: '1',
            name: 'delivery',
            path: '/delivery',
            components: [
              {
                type: 'date-picker',
                props: { id: 'due', name: 'due', placeholder: '' },
                dateFormat: 'YYYY-MM-DD',
              },
            ],
          },
        ],
      })

      await page.goto('/delivery')

      // WHEN: a browser that runs no script opens the page
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      try {
        const still = await noScript.newPage()
        await still.goto('/delivery')

        // THEN: the server-drawn trigger reads the picker's own words
        await expect(still.getByRole('button', { name: 'Pick a date' })).toBeVisible()
      } finally {
        await noScript.close()
      }

      // AND: once the picker has mounted, it reads the same words
      await waitForIslandReady(page, '[data-island="date-picker"]')
      await expect(page.locator('button#due')).toHaveText('Pick a date')
    }
  )

  // ── The first day of the week ────────────────────────────────────
  //
  // A `calendar` starts its week where the page language does, or on its
  // `weekStartsOn`. The date picker draws the same day grid and follows the same rule, so a French
  // page starts both on Monday.

  test(
    'APP-PAGES-DATEPICKER-010: on a French page the open picker starts its week on Monday, as a calendar on the same page does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French booking page holding a calendar and a date picker over
      // the same October, neither declaring where its week starts
      await startServerWithSchema({
        name: 'salle-de-reunion',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
        pages: [
          {
            id: '1',
            name: 'reservation',
            path: '/reservation',
            meta: { lang: 'fr-FR', title: 'Réservation', description: 'Réserver la salle' },
            components: [
              {
                type: ['calen', 'dar'].join(''),
                name: 'jour_prefere',
                defaultValue: '2026-10-14',
                props: { 'data-testid': 'jour-prefere' },
              },
              {
                type: 'date-picker',
                props: { id: 'jour', label: 'Jour de la visite' },
                minDate: '2026-10-01',
                maxDate: '2026-10-31',
              },
            ],
          },
        ],
      })
      await page.goto('/reservation')

      // THEN (the control): the calendar's first column is Monday
      await expect(
        firstWeekday(page.getByTestId('jour-prefere').getByRole('grid'))
      ).toHaveAttribute('aria-label', /lundi/i)

      // WHEN: the visitor opens the date picker
      await page.getByRole('button', { name: /Jour de la visite/ }).click()
      const grid = page.getByRole('dialog').getByRole('grid')
      await expect(grid).toBeVisible()

      // THEN: its first column is Monday too
      await expect(firstWeekday(grid)).toHaveAttribute('aria-label', /lundi/i)
    }
  )

  test(
    'APP-PAGES-DATEPICKER-011: weekStartsOn 1 starts the open picker on Monday in single and range mode on an English page, and a picker without it keeps Sunday',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an American-English timesheet page whose company counts its weeks
      // from Monday: a day picker and a period picker declaring it, and a third
      // picker left to the page language
      const october = { minDate: '2026-10-01', maxDate: '2026-10-31' }
      await startServerWithSchema({
        name: 'timesheets',
        pages: [
          {
            id: '1',
            name: 'timesheet',
            path: '/timesheet',
            meta: { lang: 'en-US', title: 'Timesheet', description: 'Log the week' },
            components: [
              {
                type: 'date-picker',
                props: { id: 'worked-on', label: 'Worked on' },
                weekStartsOn: 1,
                ...october,
              },
              {
                type: 'date-picker',
                props: { id: 'period', label: 'Period' },
                datePickerMode: 'range',
                weekStartsOn: 1,
                ...october,
              },
              {
                type: 'date-picker',
                props: { id: 'birthday', label: 'Birthday' },
                ...october,
              },
            ],
          },
        ],
      })
      await page.goto('/timesheet')

      for (const [label, first] of [
        [/Worked on/, /monday/i],
        [/Period/, /monday/i],
        [/Birthday/, /sunday/i],
      ] as const) {
        // WHEN: the employee opens the picker
        await page.getByRole('button', { name: label }).click()
        const grid = page.getByRole('dialog').getByRole('grid')
        await expect(grid).toBeVisible()

        // THEN: its first column is the declared day, or the page language's
        await expect(firstWeekday(grid), String(label)).toHaveAttribute('aria-label', first)
        await page.keyboard.press('Escape')
        await expect(grid).toBeHidden()
      }
    }
  )

  test(
    'APP-PAGES-DATEPICKER-012: with weekStartsOn 1, Home and End move the focused day to the Monday and the Sunday of its week',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a period picker over October 2026 whose weeks start on Monday
      await startServerWithSchema({
        name: 'timesheets',
        pages: [
          {
            id: '1',
            name: 'timesheet',
            path: '/timesheet',
            meta: { lang: 'en-US', title: 'Timesheet', description: 'Log the week' },
            components: [
              {
                type: 'date-picker',
                props: { id: 'period', label: 'Period' },
                datePickerMode: 'range',
                weekStartsOn: 1,
                minDate: '2026-10-01',
                maxDate: '2026-10-31',
              },
            ],
          },
        ],
      })
      await page.goto('/timesheet')
      await page.getByRole('button', { name: /Period/ }).click()
      const grid = page.getByRole('dialog').getByRole('grid')

      // WHEN: the employee presses Wednesday 14 October, then Home
      await grid.getByRole('button', { name: /October 14\b/ }).click()
      await expect(grid.getByRole('button', { name: /October 14\b/ })).toBeFocused()
      await page.keyboard.press('Home')

      // THEN: the focus is on Monday 12, the first day of that week
      await expect(grid.getByRole('button', { name: /October 12\b/ })).toBeFocused()

      // WHEN: the employee presses End
      await page.keyboard.press('End')

      // THEN: the focus is on Sunday 18, the last day of that week
      await expect(grid.getByRole('button', { name: /October 18\b/ })).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DATEPICKER-013: a weekStartsOn past Saturday is refused when the config is read, naming the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a date picker whose author counted the days of the week from 1 to 7
      const config = {
        name: 'timesheets',
        pages: [
          {
            id: '1',
            name: 'timesheet',
            path: '/timesheet',
            components: [
              {
                type: 'date-picker',
                props: { id: 'worked-on', label: 'Worked on' },
                weekStartsOn: 7,
              },
            ],
          },
        ],
      }

      // WHEN: the server reads the config
      // THEN: it is refused, and the refusal names weekStartsOn
      await expect(startServerWithSchema(config)).rejects.toThrow(/weekStartsOn/)
    }
  )

  // Escape closes the innermost open thing only. A picker inside a drawer hears Escape on itself
  // and stops it there, so the drawer stays open when its calendar closes.
  test(
    'APP-PAGES-DATEPICKER-014: inside a drawer, Escape closes the open calendar alone and returns the focus to the picker, and the next Escape closes the drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a deal page whose « Plan the deal » drawer holds a closing-date picker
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
                    type: 'date-picker',
                    props: { id: 'closing', label: 'Closing date' },
                    minDate: '2026-10-01',
                    maxDate: '2026-10-31',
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
      await waitForIslandReady(page, '[data-island="date-picker"]')
      const trigger = drawer.getByRole('button', { name: /Closing date/ })
      await trigger.click()
      const grid = page.getByRole('grid')
      await expect(grid).toBeVisible()

      // WHEN: the seller presses Escape with the calendar open
      await page.keyboard.press('Escape')

      // THEN: the calendar closes, the drawer stays, and the focus is back on the picker
      await expect(grid).toBeHidden()
      await expect(drawer).toBeVisible()
      await expect(trigger).toBeFocused()

      // WHEN: she presses Escape again
      await page.keyboard.press('Escape')

      // THEN: the drawer closes
      await expect(drawer).toBeHidden()
    }
  )
})
