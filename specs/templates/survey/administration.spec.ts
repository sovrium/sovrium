/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { IRIS, SURVEY, recordBy, signIn, useSeededTemplate } from './northlight'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-008)
 * Rows: docs/user-stories/template-apps/survey/stories.md, ADM-01 to ADM-03
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

interface ActivityEntry {
  readonly recordId?: string | number
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-066 — ADM-02 */
async function expectTeamActivity(page: Page, url: string): Promise<void> {
  const panelist = await recordBy(page.request, url, 'panel', [
    'email',
    'hana.sato@meridianbank.example',
  ])
  const notes = panelist.fields['notes']
  try {
    await page.request.patch(`${url}/api/tables/panel/records/${panelist.id}`, {
      data: { fields: { notes: 'Prefers mornings, Tokyo time.' } },
    })
    // The change is in the activity log, on the record it changed
    await expect
      .poll(async () => {
        const body = (await (
          await page.request.get(`${url}/api/activity?tableName=panel&action=update`)
        ).json()) as { activities?: readonly ActivityEntry[] }
        return (body.activities ?? []).some((a) => String(a.recordId) === String(panelist.id))
      })
      .toBe(true)
    // And the admin reads who holds a session in the console's people
    expect((await page.request.get(`${url}/_admin/users`)).status()).toBe(200)
  } finally {
    await page.request.patch(`${url}/api/tables/panel/records/${panelist.id}`, {
      data: { fields: { notes } },
    })
  }
}

/** APP-TEMPLATE-SURVEY-067 — ADM-03 */
async function expectDataWhereItRuns(dataDir: string): Promise<void> {
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  expect(existsSync(join(dataDir, 'storage'))).toBe(true)
}

/** APP-TEMPLATE-SURVEY-068 — ADM-01 */
async function expectFormsPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/all-forms`)
  await expect(page.getByRole('heading', { level: 1, name: 'Forms' })).toBeVisible()
  // One card per form, each with its link and its count of answers
  const survey = page.getByRole('region', { name: 'Research survey', exact: true })
  await expect(survey.getByRole('link', { name: 'Open the survey' })).toHaveAttribute(
    'href',
    SURVEY
  )
  await expect(
    survey.locator('[data-component-type="kpi"]').filter({ hasText: 'Responses' })
  ).toContainText('6')
  for (const [form, link, href] of [
    ['Research maturity quiz', 'Open the quiz', '/forms/research-maturity'],
    ['Interview booking', 'Open the booking form', '/forms/book-an-interview'],
    ['Interview check-in', 'Open the check-in', '/forms/interview-check-in'],
  ] as const) {
    const card = page.getByRole('region', { name: form, exact: true })
    await expect(card.getByRole('link', { name: link }), form).toHaveAttribute('href', href)
    await expect(card.locator('[data-component-type="kpi"]'), form).toHaveCount(1)
  }
}

test.describe('US-TEMPLATE-SURVEY-008: Administration', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-066: ADM-02 · a change made by the team is kept in the activity log, and the admin reads the people in the console',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Iris signed in
      // WHEN: she changes a panelist's notes
      // THEN: an update on that panelist in the activity log, and the console's people open
      await expectTeamActivity(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-067: ADM-03 · the app keeps its database and its files in the data directory it is started with',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted on a private data directory
      // WHEN: that directory is read
      // THEN: the database and the file storage are there
      await expectDataWhereItRuns(app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-068: ADM-01 · the template adds a Forms page at /all-forms listing its forms, each with its link and its count of answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /all-forms
      // WHEN: Iris opens it
      // THEN: a card per form with its link and its count, the survey's card reading Responses 6
      await expectFormsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-ADM-REGRESSION: the app is run and kept as the template sets it up',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-SURVEY-066: the team activity', async () => {
        await expectTeamActivity(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-067: the data where it runs', async () => {
        await expectDataWhereItRuns(app.dataDir())
      })

      await test.step('APP-TEMPLATE-SURVEY-068: the forms page', async () => {
        await expectFormsPage(page, app.url())
      })
    }
  )
})
