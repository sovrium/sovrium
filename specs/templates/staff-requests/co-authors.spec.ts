/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, apiAs, listRecords, recordBy, signIn, useSeededTemplate } from './meridian'
import type { Page } from '@playwright/test'

/** The HR reviewer the template seeds: she reads every response and decides none. */
const SARA = 'sara.lindqvist@meridian.example'

/**
 * E2E Tests for the staff-requests template: co-authors (area COL)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-006)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, COL-01
 *
 * The one row in scope is wired: its criterion asserts what the template does,
 * and the regression folds it.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-042 — COL-01 */
async function expectReviewerReadsEveryResponse(page: Page, url: string): Promise<void> {
  // Sara holds the reviewer role
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.find((u) => u.email === SARA)?.role).toBe('reviewer')
  const sara = await apiAs(url, SARA)
  try {
    // She reads every time-off request, not only her own two
    expect(await listRecords(sara, url, 'time_off_responses')).toHaveLength(6)
    // She decides none: her decision on a waiting request is refused, and it still waits
    const waiting = await recordBy(sara, url, 'time_off_responses', ['status', 'Pending'])
    const decided = await sara.patch(`${url}/api/tables/time_off_responses/records/${waiting.id}`, {
      data: { fields: { status: 'Approved' } },
    })
    expect(decided.ok()).toBe(false)
    const after = (await listRecords(page.request, url, 'time_off_responses')).find(
      (r) => String(r.id) === String(waiting.id)
    )
    expect(after?.fields['status']).toBe('Pending')
    // And the approvals page answers her as a page that does not exist
    expect((await sara.get(`${url}/approvals`)).status()).toBe(404)
  } finally {
    await sara.dispose()
  }
  // On the Responses page she reads the requests of others, Hugo's among them
  await signIn(page, url, SARA)
  await page.goto(`${url}/responses`)
  await expect(page.getByText('Family wedding abroad.').first()).toBeVisible()
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-006: Co-authors', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-042: COL-01 · the template adds a reviewer role and gives it to Sara, who reads every response without deciding any',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth declares a reviewer role that reads every response and writes no decision, given to Sara by the seed
      // WHEN: Sara lists the time-off requests, tries to approve a waiting one, opens Approvals, then the Responses page
      // THEN: all six requests, her decision refused and the request still Pending, Approvals 404, and Hugo's request read on Responses
      await expectReviewerReadsEveryResponse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-COL-REGRESSION: a co-author reads the responses',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-042: a reviewer', async () => {
        await expectReviewerReadsEveryResponse(page, app.url())
      })
    }
  )
})
