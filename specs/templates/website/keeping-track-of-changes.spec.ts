/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { JONAH, MINA, apiAs, recordBy, signIn, useSeededTemplate } from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: keeping track of changes (area COL)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-008)
 * Rows: docs/user-stories/template-apps/website/stories.md, COL-01 to COL-03
 *
 * The criterion of the one row of this area in scope asserts what the template does, and the
 * regression replays it.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-062 — COL-03 */
async function expectActivityNamesWhoChanged(page: Page, url: string): Promise<void> {
  // Jonah, an editor, changes the bio of a team member
  const jonah = await apiAs(url, JONAH)
  const person = await recordBy(jonah, url, 'team', ['name', 'Inès Morel'])
  try {
    expect(
      (
        await jonah.patch(`/api/tables/team/records/${person.id}`, {
          data: { fields: { bio: 'Leads research at the Lyon office.' } },
        })
      ).status()
    ).toBe(200)
  } finally {
    await jonah.patch(`/api/tables/team/records/${person.id}`, {
      data: { fields: { bio: person.fields['bio'] ?? null } },
    })
    await jonah.dispose()
  }

  // The activity log tells the admin it was Jonah, on that record
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `${url}/api/activity?tableName=team&action=update&pageSize=100`
      )
      const body = (await response.json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } | null }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(person.id) && a.user?.name === 'Jonah Reyes'
      )
    })
    .toBe(true)
}

test.describe('US-TEMPLATE-WEBSITE-008: Keeping track of changes', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-062: COL-03 · the activity log tells the admin who changed which record of the site',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah, an editor, and Inès Morel on the team
      // WHEN: he changes her bio and Mina reads the activity log
      // THEN: an update of that record is listed in Jonah's name
      await expectActivityNamesWhoChanged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-COL-REGRESSION: the changes to the site are kept with who made them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-WEBSITE-062: who changed which record', async () => {
        await expectActivityNamesWhoChanged(page, app.url())
      })
    }
  )
})
