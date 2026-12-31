/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { APPLICATION, ELISE, activeStep, signIn, useSeededTemplate } from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: questions side by side (area FRM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-015)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, FRM-35
 *
 * This file holds the layout of the application's questions in columns. Each criterion asserts
 * what the template does, and the regression replays them all. Every stranger answers in a fresh
 * browser context: no session, no draft.
 */

/** Run `run` in a fresh browser context, as a stranger with no session. */
async function asStranger(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-HIRING-109 — FRM-35 */
async function expectEmailAndPhoneSideBySide(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    // On a computer, the email and the phone number share one row of the first step
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${url}${APPLICATION}`)
    const start = page.getByRole('button', { name: 'Start', exact: true })
    if (await start.isVisible()) await start.click()
    const step = activeStep(page)
    const name = await step.locator('[name="full_name"]').boundingBox()
    const email = await step.locator('[name="email"]').boundingBox()
    const phone = await step.locator('[name="phone"]').boundingBox()
    if (name === null || email === null || phone === null) throw new Error('a control is not drawn')
    expect(Math.abs(email.y - phone.y)).toBeLessThanOrEqual(2)
    expect(email.x + email.width).toBeLessThan(phone.x)
    // Each about half of the row the full name takes
    expect(email.width / name.width).toBeGreaterThan(0.42)
    expect(email.width / name.width).toBeLessThan(0.52)
    expect(phone.width / name.width).toBeGreaterThan(0.42)
    expect(phone.width / name.width).toBeLessThan(0.52)
    // On a phone, the phone number sits under the email, the whole row wide
    await page.setViewportSize({ width: 390, height: 844 })
    const narrowEmail = await step.locator('[name="email"]').boundingBox()
    const narrowPhone = await step.locator('[name="phone"]').boundingBox()
    if (narrowEmail === null || narrowPhone === null) throw new Error('a control is not drawn')
    expect(narrowPhone.y).toBeGreaterThan(narrowEmail.y + narrowEmail.height)
    expect(Math.abs(narrowPhone.width - narrowEmail.width)).toBeLessThanOrEqual(1)
  })
}

test.describe('US-TEMPLATE-HIRING-015: Questions side by side', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-109: FRM-35 · the template sets the email and the phone number side by side on the first step of the application, each half the row, one under the other on a phone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the email and the phone number of the application are half wide
      // WHEN: a stranger opens the application on a computer, then on a phone
      // THEN: the two share a row on the computer, each half of it, and stack on the phone
      await expectEmailAndPhoneSideBySide(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-COLUMNS-REGRESSION: the application lays its questions out in columns as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ browser }) => {
      await test.step('APP-TEMPLATE-HIRING-109: the email and the phone number side by side', async () => {
        await expectEmailAndPhoneSideBySide(browser, app.url())
      })
    }
  )
})
