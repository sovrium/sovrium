/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Time Picker Component
 *
 */

/** The input group's edge binds the input role, as every shadcn/ui field does. */
const INPUT_TOKENS = ['--color-input'] as const

/** Asserts `upper` ends at or above the top of `lower` on the page. */
async function expectAbove(upper: Locator, lower: Locator): Promise<void> {
  const upperBox = await upper.boundingBox()
  const lowerBox = await lower.boundingBox()
  expect(upperBox, 'the upper part is laid out').not.toBeNull()
  expect(lowerBox, 'the lower part is laid out').not.toBeNull()
  expect(upperBox!.y + upperBox!.height).toBeLessThanOrEqual(lowerBox!.y + 0.5)
}

/** Every half hour from 08:00 to 18:00, the times a half-hour booking offers. */
const HALF_HOURS_24H = [
  '08:00',
  '08:30',
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
  '17:00',
  '17:30',
  '18:00',
]

/** A booking page whose appointments start on the half hour, during office hours. */
const bookingApp = (overrides: Record<string, unknown> = {}) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'booking',
      path: '/booking',
      components: [
        {
          type: 'time-picker' as const,
          props: { id: 'appointment-time', label: 'Appointment Time' },
          minTime: '08:00',
          maxTime: '18:00',
          minuteStep: 30,
          ...overrides,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-FORM-CONTROLS-TIME-PICKER: Time Picker Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TIMEPICKER-001: type: time-picker renders a time input that accepts user-entered time values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a basic time picker component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'schedule',
            path: '/schedule',
            components: [
              {
                type: 'time-picker',
                props: { id: 'meeting-time', label: 'Meeting Time' },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/schedule')

      // THEN: a time input is visible with the correct label
      const timeInput = page.getByLabel('Meeting Time')
      await expect(timeInput).toBeVisible()
      await expect(timeInput).toHaveAttribute('type', 'time')

      // WHEN: user enters a time value
      await timeInput.fill('14:30')

      // THEN: the input holds the entered time
      await expect(timeInput).toHaveValue('14:30')
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-002: timeFormat 12h shows AM/PM selector',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a time picker configured for 12-hour format
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'schedule',
            path: '/schedule',
            components: [
              {
                type: 'time-picker',
                props: { id: 'start-time', label: 'Start Time' },
                timeFormat: '12h',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/schedule')

      // THEN: the time input is visible
      const timeInput = page.getByLabel('Start Time')
      await expect(timeInput).toBeVisible()

      // AND: an AM/PM period selector is present in the component
      await expect(page.getByText(/AM|PM/)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-003: minTime and maxTime constrain the selectable range',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a time picker that has min/max time constraints
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'time-picker',
                props: { id: 'appointment-time', label: 'Appointment Time' },
                minTime: '08:00',
                maxTime: '18:00',
                minuteStep: 15,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/booking')

      // THEN: the time input is visible with min and max constraints
      const timeInput = page.getByLabel('Appointment Time')
      await expect(timeInput).toBeVisible()
      await expect(timeInput).toHaveAttribute('min', '08:00')
      await expect(timeInput).toHaveAttribute('max', '18:00')
      // AND: the step attribute reflects the minuteStep (15 min = 900 seconds)
      await expect(timeInput).toHaveAttribute('step', '900')

      // WHEN: user enters a valid time within the range
      await timeInput.fill('10:30')

      // THEN: the input accepts the valid time
      await expect(timeInput).toHaveValue('10:30')
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-004: the time picker is drawn as a field whose label sits above one input group holding the time input and a clock glyph',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booking page whose time picker is labelled and bounded to office hours
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'booking',
            path: '/booking',
            components: [
              {
                type: 'time-picker',
                props: { id: 'appointment-time', label: 'Appointment Time' },
                minTime: '08:00',
                maxTime: '18:00',
                minuteStep: 15,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/booking')

      // THEN: the picker is a shadcn/ui field, still named time-picker
      const field = page.locator('[data-component="time-picker"]')
      await expect(field).toHaveAttribute('data-slot', 'field')

      // AND: its label is the field label, drawn above the control rather than inside it
      const label = field.locator('[data-slot="field-label"]')
      await expect(label).toHaveText('Appointment Time')
      const group = field.locator('[data-slot="input-group"]')
      await expect(group).toHaveCount(1)
      await expectAbove(label, group)

      // AND: the time input is the group's one control, still named by the label and bounded
      const timeInput = page.getByLabel('Appointment Time')
      await expect(timeInput).toHaveAttribute('data-slot', 'input-group-control')
      await expect(timeInput).toHaveAttribute('type', 'time')
      await expect(timeInput).toHaveAttribute('min', '08:00')
      await expect(timeInput).toHaveAttribute('max', '18:00')
      await expect(group.locator('[data-slot="input-group-control"]')).toHaveCount(1)

      // AND: a clock glyph sits in an addon at the group's end, hidden from assistive technology
      const addon = group.locator('[data-slot="input-group-addon"][data-align="inline-end"]')
      await expect(addon).toHaveCount(1)
      await expect(addon.locator('svg[aria-hidden="true"]')).toHaveCount(1)

      // AND: the group draws its edge in the input role
      await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)

      // WHEN: user types a time inside the range
      await timeInput.fill('10:30')

      // THEN: the input holds it
      await expect(timeInput).toHaveValue('10:30')
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-005: should open a list of the allowed times, every minuteStep from minTime to maxTime, when the field is clicked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a booking page whose appointments start on the half hour, from
      // 8 in the morning to 6 in the evening
      await startServerWithSchema(bookingApp())
      await page.goto('/booking')

      // WHEN: the visitor clicks the time field
      await page.getByLabel('Appointment Time').click()

      // THEN: a list named by the field's label opens, holding every allowed
      // time and nothing else: 08:00 to 18:00, every 30 minutes, in order
      const list = page.getByRole('listbox', { name: 'Appointment Time' })
      await expect(list).toBeVisible()
      await expect(list.getByRole('option')).toHaveText(HALF_HOURS_24H)
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-006: should put the picked time in the field and close the list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the half-hour booking field, its list open
      await startServerWithSchema(bookingApp())
      await page.goto('/booking')
      const field = page.getByLabel('Appointment Time')
      await field.click()
      const list = page.getByRole('listbox', { name: 'Appointment Time' })
      await expect(list).toBeVisible()

      // WHEN: the visitor picks half past nine
      await list.getByRole('option', { name: '09:30', exact: true }).click()

      // THEN: the field holds 09:30 and the list is closed
      await expect(field).toHaveValue('09:30')
      await expect(list).toBeHidden()

      // AND: opened again, the list marks 09:30 as the chosen time
      await field.click()
      await expect(list.getByRole('option', { name: '09:30', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-007: should open with Enter, follow the arrows, pick with Enter and close with Escape',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the half-hour booking field, reached from the keyboard
      await startServerWithSchema(bookingApp())
      await page.goto('/booking')
      const field = page.getByLabel('Appointment Time')
      await field.focus()

      // WHEN: the visitor presses Enter
      await page.keyboard.press('Enter')

      // THEN: the list opens, its first time highlighted
      const list = page.getByRole('listbox', { name: 'Appointment Time' })
      await expect(list).toBeVisible()

      // WHEN: they press ArrowDown three times and Enter
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      // THEN: the highlight followed the arrows from the first time, and Enter
      // picked the time it reached: 08:00, 08:30, 09:00, 09:30
      await expect(field).toHaveValue('09:30')
      await expect(list).toBeHidden()

      // WHEN: the list is opened again and Escape is pressed
      await page.keyboard.press('Enter')
      await expect(list).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: the list closes and the time is unchanged
      await expect(list).toBeHidden()
      await expect(field).toHaveValue('09:30')
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-008: should read the list in 12-hour time with timeFormat 12h and still store the 24-hour time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the half-hour booking field, read in 12-hour time
      await startServerWithSchema(bookingApp({ timeFormat: '12h' }))
      await page.goto('/booking')

      // WHEN: the visitor opens the list
      await page.getByLabel('Appointment Time').click()

      // THEN: it reads 8:00 AM to 6:00 PM, noon as 12:00 PM
      const options = page.getByRole('listbox', { name: 'Appointment Time' }).getByRole('option')
      await expect(options).toHaveCount(21)
      await expect(options.first()).toHaveText('8:00 AM')
      await expect(options.nth(8)).toHaveText('12:00 PM')
      await expect(options.last()).toHaveText('6:00 PM')

      // WHEN: they pick 2:30 PM
      await page.getByRole('option', { name: '2:30 PM', exact: true }).click()

      // THEN: the field's value is the 24-hour time it stands for
      await expect(page.getByLabel('Appointment Time')).toHaveValue('14:30')
    }
  )

  test(
    'APP-PAGES-TIMEPICKER-009: should style the list through design.components.time-picker parts content and item',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a brand that sets its time list on a muted panel with tall rows
      await startServerWithSchema({
        ...bookingApp(),
        design: {
          components: {
            'time-picker': { parts: { content: 'bg-muted', item: 'py-3' } },
          },
        },
      })
      await page.goto('/booking')

      // WHEN: the visitor opens the list
      await page.getByLabel('Appointment Time').click()
      const list = page.getByRole('listbox', { name: 'Appointment Time' })
      await expect(list).toBeVisible()

      // THEN: the panel holding the list carries the content classes, and
      // each row the item classes
      const panel = page.locator('.bg-muted').filter({ has: list })
      await expect(panel).toHaveCount(1)
      const rows = list.getByRole('option')
      await expect(rows.first()).toHaveClass(/(^|\s)py-3(\s|$)/)
      await expect(rows.last()).toHaveClass(/(^|\s)py-3(\s|$)/)

      // AND: the panel's class is not spread onto the rows
      await expect(rows.first()).not.toHaveClass(/(^|\s)bg-muted(\s|$)/)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-TIMEPICKER-REGRESSION: time picker renders with format and constraints',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'schedule',
            path: '/schedule',
            components: [
              {
                type: 'time-picker',
                props: { id: 'meeting-time', label: 'Meeting Time' },
                timeFormat: '12h',
                minTime: '08:00',
                maxTime: '18:00',
                minuteStep: 15,
              },
            ],
          },
        ],
      })
      await page.goto('/schedule')

      await test.step('APP-PAGES-TIMEPICKER-001: renders a time selection input', async () => {
        const timeInput = page.getByLabel('Meeting Time')
        await expect(timeInput).toBeVisible()
      })

      await test.step('APP-PAGES-TIMEPICKER-002: shows AM/PM for 12h format', async () => {
        await expect(page.getByText(/AM|PM/)).toBeVisible()
      })

      await test.step('APP-PAGES-TIMEPICKER-003: has min/max time constraints', async () => {
        const timeInput = page.getByLabel('Meeting Time')
        await expect(timeInput).toHaveAttribute('min', '08:00')
        await expect(timeInput).toHaveAttribute('max', '18:00')
        await expect(timeInput).toHaveAttribute('step', '900')
      })

      await test.step('APP-PAGES-TIMEPICKER-004: drawn as a field with its label above one input group', async () => {
        const field = page.locator('[data-component="time-picker"]')
        await expect(field).toHaveAttribute('data-slot', 'field')
        const label = field.locator('[data-slot="field-label"]')
        const group = field.locator('[data-slot="input-group"]')
        await expectAbove(label, group)
        await expect(page.getByLabel('Meeting Time')).toHaveAttribute(
          'data-slot',
          'input-group-control'
        )
        await expect(
          group.locator('[data-slot="input-group-addon"][data-align="inline-end"] svg')
        ).toHaveCount(1)
        await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
      })

      await test.step('APP-PAGES-TIMEPICKER-005: a click opens the list of allowed times, every minuteStep', async () => {
        await startServerWithSchema(bookingApp())
        await page.goto('/booking')
        await page.getByLabel('Appointment Time').click()
        const list = page.getByRole('listbox', { name: 'Appointment Time' })
        await expect(list).toBeVisible()
        await expect(list.getByRole('option')).toHaveText(HALF_HOURS_24H)
      })

      await test.step('APP-PAGES-TIMEPICKER-006: a picked time fills the field and closes the list', async () => {
        const field = page.getByLabel('Appointment Time')
        const list = page.getByRole('listbox', { name: 'Appointment Time' })
        await list.getByRole('option', { name: '09:30', exact: true }).click()
        await expect(field).toHaveValue('09:30')
        await expect(list).toBeHidden()
        await field.click()
        await expect(list.getByRole('option', { name: '09:30', exact: true })).toHaveAttribute(
          'aria-selected',
          'true'
        )
      })

      await test.step('APP-PAGES-TIMEPICKER-007: Enter opens, the arrows move, Enter picks, Escape closes', async () => {
        await page.goto('/booking')
        const field = page.getByLabel('Appointment Time')
        await field.focus()
        await page.keyboard.press('Enter')
        const list = page.getByRole('listbox', { name: 'Appointment Time' })
        await expect(list).toBeVisible()
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(field).toHaveValue('09:30')
        await expect(list).toBeHidden()
        await page.keyboard.press('Enter')
        await expect(list).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(list).toBeHidden()
        await expect(field).toHaveValue('09:30')
      })

      await test.step('APP-PAGES-TIMEPICKER-008: timeFormat 12h reads the list in 12-hour time and stores 24-hour', async () => {
        await startServerWithSchema(bookingApp({ timeFormat: '12h' }))
        await page.goto('/booking')
        await page.getByLabel('Appointment Time').click()
        const options = page.getByRole('listbox', { name: 'Appointment Time' }).getByRole('option')
        await expect(options).toHaveCount(21)
        await expect(options.first()).toHaveText('8:00 AM')
        await expect(options.nth(8)).toHaveText('12:00 PM')
        await expect(options.last()).toHaveText('6:00 PM')
        await page.getByRole('option', { name: '2:30 PM', exact: true }).click()
        await expect(page.getByLabel('Appointment Time')).toHaveValue('14:30')
      })

      await test.step('APP-PAGES-TIMEPICKER-009: the list takes the content and item parts of design.components.time-picker', async () => {
        await startServerWithSchema({
          ...bookingApp(),
          design: {
            components: { 'time-picker': { parts: { content: 'bg-muted', item: 'py-3' } } },
          },
        })
        await page.goto('/booking')
        await page.getByLabel('Appointment Time').click()
        const list = page.getByRole('listbox', { name: 'Appointment Time' })
        await expect(list).toBeVisible()
        await expect(page.locator('.bg-muted').filter({ has: list })).toHaveCount(1)
        const rows = list.getByRole('option')
        await expect(rows.first()).toHaveClass(/(^|\s)py-3(\s|$)/)
        await expect(rows.last()).toHaveClass(/(^|\s)py-3(\s|$)/)
        await expect(rows.first()).not.toHaveClass(/(^|\s)bg-muted(\s|$)/)
      })
    }
  )
})
