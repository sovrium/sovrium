/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Split Button Component
 *
 */

// Split button = button-group container holding a primary `button` + a
// `dropdown-menu` trigger (the existing schema literals). The container's
// role="group" wraps both, the dropdown-menu island provides the menu.
test.describe('US-PAGES-NAVIGATION-SPLIT-BUTTON: Split Button Component', () => {
  const splitButtonSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'editor',
        path: '/editor',
        components: [
          {
            type: 'button-group',
            props: { id: 'save-split', label: 'Save actions' },
            children: [
              {
                type: 'button',
                props: { id: 'save-btn', label: 'Save' },
              },
              {
                type: 'dropdown-menu',
                triggerLabel: 'v',
                props: { id: 'save-options' },
                menuItems: [
                  { label: 'Save as Draft' },
                  { label: 'Save & Close' },
                  { label: 'Save & New' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SPLITBTN-001: button-group + dropdown-menu renders a split button pattern',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a split button (button-group containing a button and a dropdown-menu)
      await startServerWithSchema(splitButtonSchema)

      // WHEN: user navigates to the page
      await page.goto('/editor')

      // THEN: both the primary button and the dropdown trigger are visible
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
      // AND: there is a dropdown trigger button (typically an arrow/caret) within the group
      const group = page.getByRole('group', { name: 'Save actions' })
      await expect(group).toBeVisible()
      const buttons = group.getByRole('button')
      // At least 2 buttons: the primary action and the dropdown trigger
      await expect(buttons).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-SPLITBTN-002: primary button triggers its own action independently of the dropdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a rendered split button
      await startServerWithSchema(splitButtonSchema)
      await page.goto('/editor')

      // WHEN: the primary "Save" button is clicked
      const saveButton = page.getByRole('button', { name: 'Save' })
      await expect(saveButton).toBeVisible()
      await expect(saveButton).toBeEnabled()

      // THEN: the primary button is a distinct clickable element
      // (it does not open the dropdown menu)
      await saveButton.click()
      // The dropdown menu items should NOT be visible after clicking the primary button
      await expect(page.getByRole('menuitem', { name: 'Save as Draft' })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-SPLITBTN-003: keyboard navigation works across both button and dropdown trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a rendered split button (wait for dropdown-menu island to hydrate)
      await startServerWithSchema(splitButtonSchema)
      await page.goto('/editor')
      await page
        .locator('[data-island="dropdown-menu"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached' })

      // WHEN: the primary button receives keyboard focus
      const saveButton = page.getByRole('button', { name: 'Save' })
      await saveButton.focus()

      // THEN: the primary button is focused
      await expect(saveButton).toBeFocused()

      // WHEN: user presses Tab
      await page.keyboard.press('Tab')

      // THEN: the dropdown trigger receives focus (next in tab order)
      const group = page.getByRole('group', { name: 'Save actions' })
      const buttons = group.getByRole('button')
      const dropdownTrigger = buttons.nth(1)
      await expect(dropdownTrigger).toBeFocused()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SPLITBTN-REGRESSION: split button renders with primary action and dropdown menu',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(splitButtonSchema)
      await page.goto('/editor')
      await page
        .locator('[data-island="dropdown-menu"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached' })

      await test.step('APP-PAGES-SPLITBTN-001: renders split button pattern', async () => {
        await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
        const group = page.getByRole('group', { name: 'Save actions' })
        await expect(group).toBeVisible()
        await expect(group.getByRole('button')).toHaveCount(2)
      })

      await test.step('APP-PAGES-SPLITBTN-002: primary button is independent of dropdown', async () => {
        await page.getByRole('button', { name: 'Save' }).click()
        await expect(page.getByRole('menuitem', { name: 'Save as Draft' })).toBeHidden()
      })

      await test.step('APP-PAGES-SPLITBTN-003: keyboard navigation across both elements', async () => {
        const saveButton = page.getByRole('button', { name: 'Save' })
        await saveButton.focus()
        await expect(saveButton).toBeFocused()
        await page.keyboard.press('Tab')
        const group = page.getByRole('group', { name: 'Save actions' })
        const dropdownTrigger = group.getByRole('button').nth(1)
        await expect(dropdownTrigger).toBeFocused()
      })
    }
  )
})
