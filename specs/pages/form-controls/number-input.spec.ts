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
 * E2E Tests for Number Input Component
 *
 */

/** The input group's edge binds the input role, as every shadcn/ui field does. */
const INPUT_TOKENS = ['--color-input'] as const

/** The left-to-right horizontal extent of a laid-out part. */
async function extentOf(part: Locator): Promise<{ readonly left: number; readonly right: number }> {
  const box = await part.boundingBox()
  expect(box, 'the part is laid out').not.toBeNull()
  return { left: box!.x, right: box!.x + box!.width }
}

test.describe('US-PAGES-FORM-CONTROLS-NUMBER-INPUT: Number Input Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-NUMINPUT-001: type: number-input renders a number input with stepper buttons that change the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a number input component with stepper buttons enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'product',
            path: '/product',
            components: [
              {
                type: 'number-input',
                props: { id: 'quantity', label: 'Quantity' },
                min: 0,
                max: 100,
                defaultValue: 50,
                showStepper: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/product')

      // THEN: a spinbutton input is visible with the default value
      const input = page.getByRole('spinbutton', { name: 'Quantity' })
      await expect(input).toBeVisible()
      await expect(input).toHaveValue('50')

      // AND: increment and decrement stepper buttons are visible
      const incrementBtn = page.getByRole('button', { name: /increment/i })
      const decrementBtn = page.getByRole('button', { name: /decrement/i })
      await expect(incrementBtn).toBeVisible()
      await expect(decrementBtn).toBeVisible()

      // WHEN: user clicks the increment button
      await incrementBtn.click()

      // THEN: the value increases by 1 (default step)
      await expect(input).toHaveValue('51')

      // WHEN: user clicks the decrement button twice
      await decrementBtn.click()
      await decrementBtn.click()

      // THEN: the value decreases to 49
      await expect(input).toHaveValue('49')
    }
  )

  test(
    'APP-PAGES-NUMINPUT-002: min and max constrain the value range when user types out-of-bounds values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a number input that has min=1 and max=10
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'number-input',
                props: { id: 'rating', label: 'Rating' },
                min: 1,
                max: 10,
                defaultValue: 5,
                showStepper: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      const input = page.getByRole('spinbutton', { name: 'Rating' })
      await expect(input).toBeVisible()
      await expect(input).toHaveAttribute('min', '1')
      await expect(input).toHaveAttribute('max', '10')

      // WHEN: user clears input and types a value above the maximum
      await input.fill('15')
      await input.blur()

      // THEN: the value is clamped to the max (10)
      await expect(input).toHaveValue('10')

      // WHEN: user clears input and types a value below the minimum
      await input.fill('0')
      await input.blur()

      // THEN: the value is clamped to the min (1)
      await expect(input).toHaveValue('1')

      // THEN: decrement is disabled at the minimum, so the value stays there
      await expect(page.getByRole('button', { name: /decrement/i })).toBeDisabled()
      await expect(input).toHaveValue('1')
    }
  )

  test(
    'APP-PAGES-NUMINPUT-003: step controls increment amount via stepper buttons and keyboard arrows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a number input with step=5 and stepper buttons
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'pricing',
            path: '/pricing',
            components: [
              {
                type: 'number-input',
                props: { id: 'price', label: 'Price' },
                min: 0,
                max: 100,
                step: 5,
                defaultValue: 50,
                showStepper: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/pricing')

      const input = page.getByRole('spinbutton', { name: 'Price' })
      await expect(input).toBeVisible()
      await expect(input).toHaveAttribute('step', '5')
      await expect(input).toHaveValue('50')

      // WHEN: user clicks the increment stepper button
      await page.getByRole('button', { name: /increment/i }).click()

      // THEN: the value increases by the step amount (50 → 55)
      await expect(input).toHaveValue('55')

      // WHEN: user focuses the input and presses ArrowDown
      await input.focus()
      await page.keyboard.press('ArrowDown')

      // THEN: the value decreases by the step amount (55 → 50)
      await expect(input).toHaveValue('50')

      // WHEN: user presses ArrowUp twice
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')

      // THEN: the value increases by step twice (50 → 60)
      await expect(input).toHaveValue('60')
    }
  )

  test(
    'APP-PAGES-NUMINPUT-004: the number input is drawn as a field whose label sits above one input group of decrement, number and increment, and a step that would cross a bound is disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an order page whose seat count starts at its maximum of 8
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'order',
            path: '/order',
            components: [
              {
                type: 'number-input',
                props: { id: 'seats', label: 'Seats' },
                min: 1,
                max: 8,
                defaultValue: 8,
                showStepper: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/order')
      const input = page.getByRole('spinbutton', { name: 'Seats' })
      await expect(input).toHaveValue('8')

      // THEN: the control is a shadcn/ui field whose label sits above its one input group
      const field = page.locator('[data-slot="field"]').filter({ has: input })
      await expect(field).toHaveCount(1)
      const label = field.locator('[data-slot="field-label"]')
      await expect(label).toHaveText('Seats')
      const group = field.locator('[data-slot="input-group"]')
      await expect(group).toHaveCount(1)
      const labelBox = await label.boundingBox()
      const groupBox = await group.boundingBox()
      expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(groupBox!.y + 0.5)

      // AND: the group holds decrement, the number, then increment, from left to right
      await expect(input).toHaveAttribute('data-slot', 'input-group-control')
      const decrement = group.getByRole('button', { name: /decrement/i })
      const increment = group.getByRole('button', { name: /increment/i })
      await expect(decrement).toHaveAttribute('data-slot', 'input-group-button')
      await expect(increment).toHaveAttribute('data-slot', 'input-group-button')
      const [minus, number, plus] = await Promise.all([
        extentOf(decrement),
        extentOf(input),
        extentOf(increment),
      ])
      expect(minus.right).toBeLessThanOrEqual(number.left + 0.5)
      expect(number.right).toBeLessThanOrEqual(plus.left + 0.5)

      // AND: the group keeps to its value — the steps sit right beside the number, not at the column's edges
      expect(plus.right - minus.left).toBeLessThan(240)
      expect(number.left - minus.right).toBeLessThan(16)
      expect(plus.left - number.right).toBeLessThan(16)

      // AND: each step button draws a glyph, not a typed character
      await expect(decrement.locator('svg[aria-hidden="true"]')).toHaveCount(1)
      await expect(increment.locator('svg[aria-hidden="true"]')).toHaveCount(1)
      await expect(decrement).toHaveText('')
      await expect(increment).toHaveText('')

      // AND: the group draws its edge in the input role
      await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)

      // AND: at the maximum, increment is disabled and decrement is not
      await expect(increment).toBeDisabled()
      await expect(decrement).toBeEnabled()

      // WHEN: user steps down once
      await decrement.click()

      // THEN: the value drops to 7 and increment is offered again
      await expect(input).toHaveValue('7')
      await expect(increment).toBeEnabled()

      // WHEN: user types the minimum
      await input.fill('1')
      await input.blur()

      // THEN: decrement is disabled at the minimum
      await expect(decrement).toBeDisabled()
      await expect(increment).toBeEnabled()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-NUMINPUT-REGRESSION: number input supports stepper clicks, value clamping, and keyboard interaction',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form',
            path: '/form',
            components: [
              {
                type: 'number-input',
                props: { id: 'quantity', label: 'Quantity' },
                min: 0,
                max: 100,
                step: 5,
                defaultValue: 50,
                showStepper: true,
              },
            ],
          },
        ],
      })
      await page.goto('/form')

      await test.step('APP-PAGES-NUMINPUT-001: renders spinbutton and stepper buttons that change the value', async () => {
        const input = page.getByRole('spinbutton', { name: 'Quantity' })
        await expect(input).toBeVisible()
        await expect(input).toHaveValue('50')
        const incrementBtn = page.getByRole('button', { name: /increment/i })
        await expect(incrementBtn).toBeVisible()
        await incrementBtn.click()
        await expect(input).toHaveValue('55')
      })

      await test.step('APP-PAGES-NUMINPUT-002: min and max constrain the value range', async () => {
        const input = page.getByRole('spinbutton', { name: 'Quantity' })
        await expect(input).toHaveAttribute('min', '0')
        await expect(input).toHaveAttribute('max', '100')
        await input.fill('150')
        await input.blur()
        await expect(input).toHaveValue('100')
      })

      await test.step('APP-PAGES-NUMINPUT-003: keyboard ArrowUp/ArrowDown changes value by step', async () => {
        const input = page.getByRole('spinbutton', { name: 'Quantity' })
        await input.focus()
        await page.keyboard.press('ArrowDown')
        await expect(input).toHaveValue('95')
      })

      await test.step('APP-PAGES-NUMINPUT-004: one input group under its label, a step disabled at a bound', async () => {
        const input = page.getByRole('spinbutton', { name: 'Quantity' })
        // The resting edge: the previous step left the input focused, which rings the group
        await input.blur()
        const field = page.locator('[data-slot="field"]').filter({ has: input })
        await expect(field.locator('[data-slot="field-label"]')).toHaveText('Quantity')
        const group = field.locator('[data-slot="input-group"]')
        await expect(input).toHaveAttribute('data-slot', 'input-group-control')
        await expect(group.locator('[data-slot="input-group-button"]')).toHaveCount(2)
        await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
        await input.fill('100')
        await input.blur()
        await expect(group.getByRole('button', { name: /increment/i })).toBeDisabled()
      })
    }
  )
})
