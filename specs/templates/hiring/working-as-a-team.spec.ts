/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  MARC,
  apiAs,
  dataGrid,
  listRecords,
  openedDrawer,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: working as a team (area COL)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-007)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, COL-01 and COL-02
 *
 * Each criterion asserts what the template does, and the regression folds each one.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-075 — COL-01 */
async function expectMemberReadsAnswers(url: string): Promise<void> {
  // Marc, a member added by the admin, reads every application and every reference
  const marc = await apiAs(url, MARC)
  try {
    expect(await listRecords(marc, url, 'application_responses')).toHaveLength(8)
    expect(await listRecords(marc, url, 'reference_responses')).toHaveLength(4)
  } finally {
    await marc.dispose()
  }
  // While nobody can make an account for themselves
  const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'stranger@mailbox.example',
      password: 'Stranger-Password-2026',
      name: 'A Stranger',
    }),
  })
  expect(signUp.ok).toBe(false)
}

/** APP-TEMPLATE-HIRING-076 — COL-02 */
async function expectCandidateComments(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/candidates`)
  await rowOpener(dataGrid(page), 'full_name', 'Noor Haddad').click()
  const drawer = openedDrawer(page)
  // The team discusses Noor beside her record, in the Comments tab of her drawer
  await drawer.getByRole('tab', { name: 'Comments' }).click()
  const composer = drawer.getByRole('textbox', { name: 'Write a comment' })
  await expect(composer).toBeVisible()
  await composer.fill('Strong on espresso, ask her about weekend closing.')
  await drawer.getByRole('button', { name: 'Submit comment' }).click()
  await expect(drawer).toContainText('Strong on espresso, ask her about weekend closing.')
}

test.describe('US-TEMPLATE-HIRING-007: Working as a team', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-075: COL-01 · a member of the team reads every application and reference, while sign-up stays closed to anyone else',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Marc, a member, seeded by the admin
      // WHEN: he lists the applications and the references, and a stranger tries to sign up
      // THEN: eight applications, four references, and the sign-up refused
      await expectMemberReadsAnswers(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-076: COL-02 · the template adds comments to the candidate drawer, so the team discusses a candidate beside the record',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the candidate drawer, which holds a comment thread
      // WHEN: Elise opens the Comments tab of Noor Haddad's drawer and comments
      // THEN: the comment shows in the drawer
      await expectCandidateComments(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-COL-REGRESSION: the team works on the answers as the template allows it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-HIRING-076: comments on a candidate', async () => {
        await expectCandidateComments(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-075: a member reads the answers', async () => {
        await expectMemberReadsAnswers(app.url())
      })
    }
  )
})
