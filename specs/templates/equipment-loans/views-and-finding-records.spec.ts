/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ANA,
  MARCO,
  dataGrid,
  loanOf,
  REQUESTED,
  pickView,
  recordRows,
  signIn,
  useSeededTemplate,
  viewsSwitcher,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: views and finding records (area VEW)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-003)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, VEW-01 to VEW-03
 *
 * Every criterion here asserts what the template does and is folded into the
 * regression.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-024 — VEW-01 */
async function expectGridNumbersAndPinnedTag(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/equipment`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)
  // Each record carries its number, before the asset tag, which stays in place
  await expect(grid.locator('thead th').first()).toHaveText(/#/)
  await expect(recordRows(grid).first().locator('td').first()).toHaveText(/^\s*1\s*$/)
  const position = await recordRows(grid)
    .first()
    .locator('td[data-field="asset_tag"]')
    .evaluate((cell) => getComputedStyle(cell).position)
  expect(position).toBe('sticky')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-025 — VEW-02 */
async function expectSavedViewsShared(page: Page, url: string): Promise<void> {
  // Ana, a member, finds the views the admin finds, and applies one
  await signIn(page, url, ANA)
  await page.goto(`${url}/loans`)
  const views = viewsSwitcher(page)
  for (const name of ['Open loans', 'Requests to approve', 'Returned', 'All loans']) {
    await expect(views.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await pickView(page, 'Requests to approve')
  await expect(recordRows(dataGrid(page))).toHaveCount(1)
  await expect(page.getByRole('button', { name: /save view|edit view|new view/i })).toHaveCount(0)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-026 — VEW-03 */
async function expectEquipmentSearch(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/equipment`)
  const grid = dataGrid(page)
  const search = page.getByRole('searchbox', { name: 'Search equipment' })
  await search.fill('kit')
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText('LED panel kit')
  await search.fill('Steadicam')
  await expect(recordRows(grid)).toHaveCount(0)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-087 — VEW-01 */
async function expectLoanEditedInItsCell(page: Page, url: string): Promise<void> {
  const loan = await loanOf(page.request, url, REQUESTED, 'Requested')
  const note = String(loan.fields['note'])
  try {
    // The loans grid takes a loan's note in its own cell, as a spreadsheet does
    await page.goto(`${url}/loans`)
    const grid = dataGrid(page)
    // Pin the row by its position: once the cell is in edit mode its text sits in an input,
    // which a hasText filter no longer matches
    await expect(grid).toContainText(note)
    const position = (await recordRows(grid).allInnerTexts()).findIndex((text) =>
      text.includes(note)
    )
    expect(position).toBeGreaterThanOrEqual(0)
    const cell = recordRows(grid).nth(position).locator('td[data-field="note"]')
    await cell.dblclick()
    const editor = cell.locator('input')
    await editor.fill('Car commercial, exterior shots at dawn')
    await editor.press('Enter')
    await expect
      .poll(async () => (await loanOf(page.request, url, REQUESTED, 'Requested')).fields['note'])
      .toBe('Car commercial, exterior shots at dawn')
    // The due-back date is edited in place too; the status stays with the sheet
    await expect(recordRows(grid).first().locator('td[data-field="due_back"]')).not.toHaveAttribute(
      'aria-readonly',
      'true'
    )
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note } },
    })
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-003: Views and finding records', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-024: VEW-01 · the equipment grid numbers its records and keeps the asset tag in place when it scrolls sideways',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the equipment grid
      // WHEN: he reads it
      // THEN: numbered records and a pinned asset tag
      await expectGridNumbersAndPinnedTag(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-025: VEW-02 · a member finds the saved views of the loans and applies them, with nothing to change them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, a member, on the loans grid
      // WHEN: she applies Requests to approve
      // THEN: the four views are hers, one request remains, nothing offers to edit a view
      await expectSavedViewsShared(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-026: VEW-03 · searching the equipment keeps the items that match, and none when nothing does',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the equipment grid
      // WHEN: he searches for kit, then for a Steadicam
      // THEN: the camera kit and the LED panel kit, then nothing
      await expectEquipmentSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-087: VEW-01 · the loans grid is edited in place: Marco changes the note of the camera request in its cell and it is saved, and the due-back date is editable there too',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the loans grid, and the mirrorless camera body B request
      // WHEN: he double-clicks its Note cell, types a new note and presses Enter
      // THEN: the loan holds the new note, and the Due back cells are not read-only
      await expectLoanEditedInItsCell(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-VEW-REGRESSION: the views and the ways of finding records the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-024: the equipment grid', async () => {
        await expectGridNumbersAndPinnedTag(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-026: searching the equipment', async () => {
        await expectEquipmentSearch(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-087: the loans grid is edited in place: Marco changes the note of the camera request in its cell and it is saved, and the due-back date is editable there too', async () => {
        await expectLoanEditedInItsCell(page, url)
      })

      // Last: it signs Ana in on this page
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-025: shared saved views', async () => {
        await expectSavedViewsShared(page, url)
      })
    }
  )
})
