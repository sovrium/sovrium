/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import { ELISE, scaffoldNotes, signIn, useSeededTemplate } from './harbor'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: import and export (area OPS)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-013)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, OPS-01 to OPS-03
 *
 * The trash for deleted forms (OPS-03) is out of scope by product design. Each
 * criterion asserts what the template does, and the regression folds each one. The import of a Fillout form itself is the storyline's last criterion.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-098 — OPS-01 */
async function expectApplicationsExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/application_responses`)
  // Export CSV downloads every application, a row each, with its answers
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Application controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('application_responses.csv')
  const csv = await readFile((await file.path()) ?? '', 'utf8')
  const lines = csv.trim().split(/\r?\n/)
  expect(lines[0]).toContain('full_name')
  expect(lines[0]).toContain('role')
  expect(lines).toHaveLength(9)
  expect(csv).toContain('Noor Haddad')
}

/** APP-TEMPLATE-HIRING-099 — OPS-02 */
async function expectOtherFormToolsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to bring a form across from the other form tools too
  for (const source of ['typeform:', 'jotform:', 'google-forms:']) {
    expect(notes, source).toContain(`sovrium import fetch ${source}`)
  }
}

test.describe('US-TEMPLATE-HIRING-013: Import and export', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-098: OPS-01 · Export CSV above the applications downloads every application, a row each, with its answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the eight seeded applications, Elise signed in
      // WHEN: she presses Export CSV above them
      // THEN: a CSV of eight rows under a header of the questions
      await expectApplicationsExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-099: OPS-02 · the template tells, in the scaffold notes, how to bring a Typeform, a Jotform or a Google Forms form across too',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the other sources
      // WHEN: its notes are read
      // THEN: the fetch line of each of the three tools
      await expectOtherFormToolsExplained()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-OPS-REGRESSION: the answers leave the app as the template lets them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-HIRING-099: other form tools explained', async () => {
        await expectOtherFormToolsExplained()
      })

      await test.step('APP-TEMPLATE-HIRING-098: the CSV export', async () => {
        await expectApplicationsExported(page, app.url())
      })
    }
  )
})
