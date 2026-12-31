/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  SEED_DAY,
  dataGrid,
  listRecords,
  recordRows,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: deleting requests (area REC)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-003)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, REC-01
 *
 * The one row in scope is wired: its criterion asserts what the template does,
 * and the regression folds it.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-017 — REC-01 */
async function expectSelectedResponsesDeleted(page: Page, url: string): Promise<void> {
  // Two test responses, then deleted together from the grid
  for (const note of ['REC-01 test one', 'REC-01 test two']) {
    await page.request.post(`${url}/api/tables/time_off_responses/records`, {
      data: {
        fields: {
          team: 'Sales',
          leave_type: 'Training day',
          start_date: SEED_DAY,
          end_date: SEED_DAY,
          note,
        },
      },
    })
  }
  try {
    await page.goto(`${url}/time_off_responses`)
    const grid = dataGrid(page)
    await expect(recordRows(grid)).toHaveCount(8)
    for (const note of ['REC-01 test one', 'REC-01 test two']) {
      await recordRows(grid).filter({ hasText: note }).getByRole('checkbox').check()
    }
    // The selection bar counts the rows ticked and offers to delete them
    await expect(page.getByText('2 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    // The bar asks to confirm in place, and Delete again removes them
    await expect(page.getByText('Delete 2 records?')).toBeVisible()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(recordRows(grid)).toHaveCount(6)
  } finally {
    for (const row of (await listRecords(page.request, url, 'time_off_responses')).filter((r) =>
      String(r.fields['note'] ?? '').startsWith('REC-01 test')
    )) {
      await page.request.delete(`${url}/api/tables/time_off_responses/records/${row.id}`)
    }
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-003: Deleting requests', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-017: REC-01 · the template lets the manager tick responses in the time-off grid and delete them together from its selection bar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the time-off grid declares selection mode multiple
      // WHEN: Ines ticks two test responses, presses Delete in the selection bar and confirms
      // THEN: the six seeded requests remain
      await expectSelectedResponsesDeleted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-REC-REGRESSION: the manager clears the responses she no longer needs',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-017: delete selected', async () => {
        await expectSelectedResponsesDeleted(page, app.url())
      })
    }
  )
})
