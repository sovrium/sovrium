/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Radio Group Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-002: Radio Group Component', () => {
  const radioSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'survey',
        path: '/survey',
        components: [
          {
            type: 'radio-group',
            props: { id: 'plan-selector', label: 'Choose your plan' },
            options: [
              { label: 'Free', value: 'free' },
              { label: 'Pro', value: 'pro', icon: 'star' },
              { label: 'Enterprise', value: 'enterprise' },
            ],
            defaultValue: 'pro',
            orientation: 'vertical',
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-RADIO-001: type: radio-group renders labeled radio options from options array',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a radio group containing three options
      await startServerWithSchema(radioSchema)

      // WHEN: user navigates to the page
      await page.goto('/survey')

      // THEN: all three radio options are visible with their labels
      await expect(page.getByRole('radio', { name: 'Free' })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Pro' })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Enterprise' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RADIO-002: defaultValue pre-selects the matching radio option',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a radio group with defaultValue: "pro"
      await startServerWithSchema(radioSchema)

      // WHEN: user navigates to the page
      await page.goto('/survey')

      // THEN: the "Pro" radio is checked by default
      await expect(page.getByRole('radio', { name: 'Pro' })).toBeChecked()
      // AND: the other options are not checked
      await expect(page.getByRole('radio', { name: 'Free' })).not.toBeChecked()
      await expect(page.getByRole('radio', { name: 'Enterprise' })).not.toBeChecked()
    }
  )

  test(
    'APP-PAGES-RADIO-003: clicking a different option deselects the current one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a radio group with "Pro" pre-selected
      await startServerWithSchema(radioSchema)
      await page.goto('/survey')
      await expect(page.getByRole('radio', { name: 'Pro' })).toBeChecked()

      // WHEN: user clicks the "Enterprise" option
      await page.getByRole('radio', { name: 'Enterprise' }).click()

      // THEN: "Enterprise" is now checked and "Pro" is deselected
      await expect(page.getByRole('radio', { name: 'Enterprise' })).toBeChecked()
      await expect(page.getByRole('radio', { name: 'Pro' })).not.toBeChecked()
    }
  )

  test(
    'APP-PAGES-RADIO-004: disabled option is visible but cannot be selected',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a radio group where one option is disabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'survey',
            path: '/survey',
            components: [
              {
                type: 'radio-group',
                props: { id: 'tier-selector', label: 'Select tier' },
                options: [
                  { label: 'Basic', value: 'basic' },
                  { label: 'Premium', value: 'premium', disabled: true },
                  { label: 'Ultimate', value: 'ultimate' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/survey')

      // THEN: the disabled radio is visible but not interactive
      const premiumRadio = page.getByRole('radio', { name: 'Premium' })
      await expect(premiumRadio).toBeVisible()
      await expect(premiumRadio).toBeDisabled()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-RADIO-GROUP-REGRESSION: user can interact with radio group options',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(radioSchema)
      await page.goto('/survey')

      await test.step('APP-PAGES-RADIO-001: renders all radio options', async () => {
        await expect(page.getByRole('radio', { name: 'Free' })).toBeVisible()
        await expect(page.getByRole('radio', { name: 'Pro' })).toBeVisible()
        await expect(page.getByRole('radio', { name: 'Enterprise' })).toBeVisible()
      })

      await test.step('APP-PAGES-RADIO-002: defaultValue pre-selects Pro', async () => {
        await expect(page.getByRole('radio', { name: 'Pro' })).toBeChecked()
      })

      await test.step('APP-PAGES-RADIO-003: clicking Enterprise deselects Pro', async () => {
        await page.getByRole('radio', { name: 'Enterprise' }).click()
        await expect(page.getByRole('radio', { name: 'Enterprise' })).toBeChecked()
        await expect(page.getByRole('radio', { name: 'Pro' })).not.toBeChecked()
      })

      await test.step('APP-PAGES-RADIO-004: a disabled option renders but cannot be selected', async () => {
        // Adding a disabled option would invalidate the selection state asserted above, so this
        // re-boots, AFTER those steps.
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'survey',
              path: '/survey',
              components: [
                {
                  type: 'radio-group',
                  props: { id: 'tier-selector', label: 'Select tier' },
                  options: [
                    { label: 'Basic', value: 'basic' },
                    { label: 'Premium', value: 'premium', disabled: true },
                    { label: 'Ultimate', value: 'ultimate' },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/survey')

        const premium = page.getByRole('radio', { name: 'Premium' })
        // Visible AND disabled — hiding it would also make it unselectable,
        // which is a different behaviour.
        await expect(premium).toBeVisible()
        await expect(premium).toBeDisabled()
        // Control: a sibling option in the same group is still selectable.
        await expect(page.getByRole('radio', { name: 'Ultimate' })).toBeEnabled()
      })
    }
  )
})
