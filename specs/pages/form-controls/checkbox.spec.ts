/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Checkbox Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-001: Checkbox Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CHECKBOX-001: type: checkbox renders a clickable checkbox input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a basic checkbox component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'terms-checkbox', label: 'I agree to the terms' },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the checkbox is rendered and visible
      await expect(page.getByRole('checkbox', { name: 'I agree to the terms' })).toBeVisible()
      // AND: the checkbox is unchecked by default
      await expect(page.getByRole('checkbox', { name: 'I agree to the terms' })).not.toBeChecked()
    }
  )

  test(
    'APP-PAGES-CHECKBOX-002: checked: true renders the checkbox in a checked state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a checkbox that has checked: true
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'newsletter-checkbox', label: 'Subscribe to newsletter' },
                checked: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the checkbox is rendered in a checked state
      await expect(page.getByRole('checkbox', { name: 'Subscribe to newsletter' })).toBeChecked()
    }
  )

  test(
    'APP-PAGES-CHECKBOX-003: indeterminate: true renders the checkbox with a dash indicator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a checkbox in indeterminate state
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'select-all', label: 'Select all items' },
                indeterminate: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the checkbox is visible and has aria-checked="mixed" for indeterminate state
      const checkbox = page.getByRole('checkbox', { name: 'Select all items' })
      await expect(checkbox).toBeVisible()
      await expect(checkbox).toHaveAttribute('aria-checked', 'mixed')
    }
  )

  test(
    'APP-PAGES-CHECKBOX-004: disabled checkbox cannot be toggled by user interaction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a disabled checkbox
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'locked-checkbox', label: 'Locked option', disabled: true },
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/settings')

      // THEN: the checkbox is visible but disabled
      const checkbox = page.getByRole('checkbox', { name: 'Locked option' })
      await expect(checkbox).toBeVisible()
      await expect(checkbox).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-CHECKBOX-005: clicking an unchecked checkbox toggles it to checked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an unchecked checkbox
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'toggle-checkbox', label: 'Enable feature' },
              },
            ],
          },
        ],
      })
      await page.goto('/settings')
      const checkbox = page.getByRole('checkbox', { name: 'Enable feature' })
      await expect(checkbox).not.toBeChecked()

      // WHEN: user clicks the checkbox
      await checkbox.click()

      // THEN: the checkbox becomes checked
      await expect(checkbox).toBeChecked()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CHECKBOX-REGRESSION: user can interact with checkbox in all states',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with multiple checkbox variants. Labels overlap ("Checked
      // option" is a substring of "Unchecked option"), so every locator below
      // uses `{ exact: true }` to bind to the single matching <label>.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'unchecked', label: 'Unchecked option' },
              },
              {
                type: 'checkbox',
                props: { id: 'checked', label: 'Checked option' },
                checked: true,
              },
              {
                type: 'checkbox',
                props: { id: 'indeterminate', label: 'Partial selection' },
                indeterminate: true,
              },
              {
                type: 'checkbox',
                props: { id: 'disabled', label: 'Disabled option', disabled: true },
              },
            ],
          },
        ],
      })
      await page.goto('/settings')

      await test.step('APP-PAGES-CHECKBOX-001: basic checkbox renders unchecked', async () => {
        await expect(
          page.getByRole('checkbox', { name: 'Unchecked option', exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('checkbox', { name: 'Unchecked option', exact: true })
        ).not.toBeChecked()
      })

      await test.step('APP-PAGES-CHECKBOX-002: checked: true renders checked', async () => {
        await expect(
          page.getByRole('checkbox', { name: 'Checked option', exact: true })
        ).toBeChecked()
      })

      await test.step('APP-PAGES-CHECKBOX-003: indeterminate renders mixed state', async () => {
        await expect(
          page.getByRole('checkbox', { name: 'Partial selection', exact: true })
        ).toHaveAttribute('aria-checked', 'mixed')
      })

      await test.step('APP-PAGES-CHECKBOX-004: disabled checkbox is non-interactive', async () => {
        await expect(
          page.getByRole('checkbox', { name: 'Disabled option', exact: true })
        ).toBeDisabled()
      })

      await test.step('APP-PAGES-CHECKBOX-005: click toggles checkbox state', async () => {
        const checkbox = page.getByRole('checkbox', { name: 'Unchecked option', exact: true })
        await checkbox.click()
        await expect(checkbox).toBeChecked()
      })

      {
        await test.step('APP-PAGES-CHECKBOX-REGRESSION-2: a reader ticks a box and the row it sits in does not move under them', async () => {
          // GIVEN: consolidated configuration from the @spec test above
          await startServerWithSchema(
            {
              name: 'test-app',
              pages: [
                {
                  id: '1',
                  name: 'settings',
                  path: '/settings',
                  components: [
                    {
                      type: 'checkbox',
                      props: { id: 'steady-checkbox', label: 'Remind me before the close date' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/settings')
          await expect(
            page.locator('[data-island="checkbox"][data-island-ready="true"]')
          ).toHaveCount(1)
        })

        await test.step('APP-PAGES-CHECKBOX-006: ticking the box leaves it where it was', async () => {
          const checkbox = page.locator('[role="checkbox"]')
          const before = await checkbox.boundingBox()
          await checkbox.click()
          await expect(checkbox).toBeChecked()
          const after = await checkbox.boundingBox()
          expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(0.5)
        })
      }
    }
  )

  // ── A TICK DOES NOT MOVE THE BOX ─────────────────────────────────────────────
  //
  // The box stays still when it is ticked and when it is cleared.
  //
  // The twin of `ADMIN-DESIGN-SYSTEM-163`, and it belongs here too: the mechanism is
  // `CheckboxIsland`, which ships in every app. An indicator unmounted while the box is unchecked
  // would change the baseline of the `inline-flex` label around it, and the whole row would step by
  // about 2 px.
  test(
    'APP-PAGES-CHECKBOX-006: a checkbox stays where it is drawn when it is ticked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with an unchecked checkbox
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'settings',
            path: '/settings',
            components: [
              {
                type: 'checkbox',
                props: { id: 'steady-checkbox', label: 'Remind me before the close date' },
              },
            ],
          },
        ],
      })
      await page.goto('/settings')

      // THE ISLAND HAS TO BE MOUNTED BEFORE ANYTHING IS MEASURED. The SSR
      // skeleton draws a native `<input type="checkbox">` and the island
      // replaces it with a `<span role="checkbox">` of a different size;
      // reading across that swap would report a step that is hydration and not the tick.
      await expect(page.locator('[data-island="checkbox"][data-island-ready="true"]')).toHaveCount(
        1
      )
      const checkbox = page.locator('[role="checkbox"]')
      await expect(checkbox).toBeVisible()

      // WHEN: the reader ticks it
      const before = await checkbox.boundingBox()
      expect(before?.height ?? 0, 'the box has no painted height to hold still').toBeGreaterThan(0)
      await checkbox.click()

      // THEN — THE CONTROL FIRST: the click really did something. Without it,
      // "the box did not move" is satisfied by a click that changed nothing.
      await expect(
        checkbox,
        'the click did not tick the box — nothing below is a test of anything'
      ).toBeChecked()

      // AND: the box is exactly where it was. Half a pixel of tolerance rather
      // than zero, because sub-pixel layout is a fact about the renderer and a 2 px step is what a
      // reader would see.
      const after = await checkbox.boundingBox()
      const dy = Math.round(((after?.y ?? 0) - (before?.y ?? 0)) * 100) / 100
      expect(Math.abs(dy), `the checkbox moved ${String(dy)} px when it was ticked`).toBeLessThan(
        0.5
      )
    }
  )
})
