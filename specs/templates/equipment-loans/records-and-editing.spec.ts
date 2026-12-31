/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ANA,
  BACK_BY,
  MARCO,
  apiAs,
  dataGrid,
  listRecords,
  loanOf,
  recordBy,
  recordRows,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: records and editing (area REC)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-004)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, REC-01 to REC-03
 *
 * Every criterion here asserts what the template does and is folded into the
 * regression.
 */

/** Remove every loan whose note is `note`. */
async function removeLoans(page: Page, url: string, note: string): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'loans')).filter(
    (r) => r.fields['note'] === note
  )) {
    await page.request.delete(`${url}/api/tables/loans/records/${row.id}`)
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-027 — REC-02 */
async function expectAdminDeletesMemberCannot(page: Page, url: string): Promise<void> {
  // The admin records a loan, then deletes it
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  const crew = await recordBy(page.request, url, 'crew', ['name', 'Idris Okafor'])
  const created = await page.request.post(`${url}/api/tables/loans/records`, {
    data: {
      fields: { equipment: item.id, crew_member: crew.id, due_back: BACK_BY, note: 'REC-02 loan' },
    },
  })
  expect(created.status()).toBeLessThan(300)
  const loan = await recordBy(page.request, url, 'loans', ['note', 'REC-02 loan'])
  expect((await page.request.delete(`${url}/api/tables/loans/records/${loan.id}`)).ok()).toBe(true)
  await page.goto(`${url}/loans`)
  await expect(recordRows(dataGrid(page))).toHaveCount(5)

  // Ana, a member, cannot delete one, and the loan stays
  const ana = await apiAs(url, ANA)
  try {
    const hers = await loanOf(ana, url, '24–70 mm zoom lens')
    expect((await ana.delete(`/api/tables/loans/records/${hers.id}`)).status()).toBe(404)
    expect((await listRecords(ana, url, 'loans')).some((r) => r.id === hers.id)).toBe(true)
  } finally {
    await ana.dispose()
    await removeLoans(page, url, 'REC-02 loan')
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-028 — REC-01 */
async function expectLoanDuplicated(page: Page, url: string): Promise<void> {
  // Idris's cinema camera loan, out now, is taken again for the next shoot
  const loan = await loanOf(page.request, url, 'Cinema camera kit')
  const note = String(loan.fields['note'])
  await page.goto(`${url}/loans`)
  const grid = dataGrid(page)
  await expect(recordRows(grid).first()).toBeVisible()
  // The row's … menu holds Duplicate
  const row = recordRows(grid).filter({ hasText: note }).first()
  await row.getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  try {
    // The copy is a new request for the same item and crew member, not yet out
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'loans')).filter(
            (r) => r.fields['note'] === note && r.id !== loan.id
          ).length,
        { timeout: 15_000 }
      )
      .toBe(1)
    const copy = (await listRecords(page.request, url, 'loans')).find(
      (r) => r.fields['note'] === note && r.id !== loan.id
    )
    expect(copy?.fields['status']).toBe('Requested')
    expect(copy?.fields['out_on'] ?? null).toBeNull()
    expect(String(copy?.fields['ref'])).not.toBe(String(loan.fields['ref']))
  } finally {
    await removeCopies(page, url, note, loan.id)
  }
}

/** Remove every loan with `note` other than the one kept. */
async function removeCopies(
  page: Page,
  url: string,
  note: string,
  kept: string | number
): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'loans')).filter(
    (r) => r.fields['note'] === note && r.id !== kept
  )) {
    await page.request.delete(`${url}/api/tables/loans/records/${row.id}`)
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-029 — REC-03 */
async function expectDroppedCsvAddsItems(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/equipment`)
  // Import CSV above the equipment grid opens the import, whose first step takes a dropped file
  await page.getByRole('button', { name: 'Import CSV' }).click()
  const wizard = page.getByRole('dialog', { name: 'Import CSV' })
  await expect(wizard.getByText('Drag and drop a CSV file here')).toBeVisible()
  const csv = 'asset_tag,name,category,condition\nFN-AUD-020,Lavalier spare,Audio,Good\n'
  await wizard.locator('input[type="file"]').setInputFiles({
    name: 'new-kit.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  })
  // The columns match the fields by name, and the check says the row will be added
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  const added = wizard.locator('[data-import-outcome="added"]')
  await expect(added).toHaveText(/^1\s*added$/)
  await wizard.getByRole('button', { name: 'Import', exact: true }).click()
  try {
    await expect(wizard.getByText('1 record imported')).toBeVisible({ timeout: 30_000 })
    await wizard.getByRole('button', { name: 'Done' }).click()
    await expect(dataGrid(page)).toContainText('Lavalier spare')
    expect(
      (await listRecords(page.request, url, 'equipment')).some(
        (r) => r.fields['asset_tag'] === 'FN-AUD-020'
      )
    ).toBe(true)
  } finally {
    for (const row of (await listRecords(page.request, url, 'equipment')).filter(
      (r) => r.fields['asset_tag'] === 'FN-AUD-020'
    )) {
      await page.request.delete(`${url}/api/tables/equipment/records/${row.id}`)
    }
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-004: Records and editing', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-027: REC-02 · the admin deletes a loan, and a member is answered 404 deleting one and the loan stays',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, the admin, and Ana, a member
      // WHEN: Marco records and deletes a loan, Ana tries to delete hers
      // THEN: Marco's loan is gone, Ana gets a 404 and hers stays
      await expectAdminDeletesMemberCannot(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-028: REC-01 · a loan duplicated from its row menu on the loans grid comes back as a new request for the same item and crew member, not yet out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Idris's cinema camera loan, out now, on the loans grid
      // WHEN: Marco picks Duplicate in its row's Actions menu
      // THEN: one new loan with the same note, Requested, with no Out on and a number of its own
      await expectLoanDuplicated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-029: REC-03 · a CSV of new kit dropped in the Import CSV window above the equipment grid adds its items to the grid',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the equipment grid
      // WHEN: he opens Import CSV and drops new-kit.csv, holding a spare lavalier
      // THEN: one record imported, and the spare lavalier is in the grid
      await expectDroppedCsvAddsItems(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-REC-REGRESSION: records are deleted as the template allows',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-027: who deletes a loan', async () => {
        await expectAdminDeletesMemberCannot(page, app.url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-028: a loan duplicated from its row menu on the loans grid comes back as a new request for the same item and crew member, not yet out', async () => {
        await expectLoanDuplicated(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-029: a CSV of new kit dropped in the Import CSV window above the equipment grid adds its items to the grid', async () => {
        await expectDroppedCsvAddsItems(page, url)
      })
    }
  )
})
