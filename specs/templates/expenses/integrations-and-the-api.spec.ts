/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  listRecords,
  recordBy,
  scaffoldTemplate,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-011)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, INT-01 and INT-04
 *
 * The listed connectors (INT-02, INT-03) are out of scope by product design and have no criterion.
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-065 — INT-01 */
async function expectRowsThroughTheApi(page: Page, url: string): Promise<void> {
  expect(await listRecords(page.request, url, 'expenses')).toHaveLength(6)
  const office = await recordBy(page.request, url, 'budgets', ['category', 'Office'])
  try {
    const patched = await page.request.patch(`${url}/api/tables/budgets/records/${office.id}`, {
      data: { fields: { notes: 'Plants are office supplies' } },
    })
    expect(patched.status()).toBe(200)
    expect(
      (await recordBy(page.request, url, 'budgets', ['category', 'Office'])).fields['notes']
    ).toBe('Plants are office supplies')
  } finally {
    await page.request.patch(`${url}/api/tables/budgets/records/${office.id}`, {
      data: { fields: { notes: office.fields['notes'] ?? null } },
    })
  }
  expect((await fetch(`${url}/api/tables/expenses/records`)).status).not.toBe(200)
}

/** APP-TEMPLATE-EXPENSES-066 — INT-04 */
async function expectTwoStepBlockInUse(page: Page, url: string): Promise<void> {
  // Beside its two toolbars, the scaffold carries the library's two-step verification page
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const blocks = await readdir(join(scaffold.dir, 'library', 'block'))
    expect(blocks).toContain('two-step.yaml')
    const block = await readFile(join(scaffold.dir, 'library', 'block', 'two-step.yaml'), 'utf8')
    expect(block.split('\n')[0]).toMatch(/^# sovrium-library: block\/auth-two-factor@/)
  } finally {
    await scaffold.cleanup()
  }
  // It is the page the sign-in sends a two-step account to: opened with no sign-in waiting, it says so
  await page.context().clearCookies()
  await page.goto(`${url}/two-step`)
  const back = page.getByRole('link', { name: /sign in/i }).first()
  await expect(back).toBeVisible()
  // The engine draws that link from auth.loginPage: it leads to the template's /sign-in, never /login
  await expect(back).toHaveAttribute('href', /^(\/sign-in|https?:\/\/[^/]+\/sign-in)(\?.*)?$/)
  await back.click()
  await expect(page).toHaveURL(new RegExp(`^${url}/sign-in`))
  await expect(page.locator('input[type="password"]').first()).toBeVisible()
  await expect(page.getByLabel(/code/i)).toHaveCount(0)
}

test.describe('US-TEMPLATE-EXPENSES-011: Integrations and the API', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-065: INT-01 · a signed-in person reads and writes the rows of each sheet through the web API, which gives nothing to a stranger',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia, signed in, and a stranger
      // WHEN: Nadia lists the expenses and edits a budget line; the stranger asks too
      // THEN: six rows, the edit written, the stranger refused
      await expectRowsThroughTheApi(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-066: INT-04 · the template installs the library two-step verification page as its third block, at /two-step where the sign-in sends a two-step account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose library/block/two-step.yaml comes from block/auth-two-factor and a page places it at /two-step
      // WHEN: the scaffold's library is read and /two-step is opened with no sign-in waiting
      // THEN: the block is there with its origin line, and the page sends the visitor back to sign in
      await expectTwoStepBlockInUse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-INT-REGRESSION: the rows reach other tools through the API',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-EXPENSES-065: the web API', async () => {
        await expectRowsThroughTheApi(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-066: the two-step verification block', async () => {
        await expectTwoStepBlockInUse(page, app.url())
      })
    }
  )
})
