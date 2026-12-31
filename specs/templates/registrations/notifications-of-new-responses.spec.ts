/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  SAM,
  listRuns,
  removeRegistrations,
  sendRegistration,
  signIn,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: notifications of new responses (area AUT)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-005)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, AUT-01 and AUT-02
 *
 * Both rows in scope assert what the template does, and the regression replays them. The app boots
 * with a mail server whose own sender is another address, so the address a message leaves from is
 * the template's.
 */

const mailpit = new MailpitHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-046 — AUT-01 */
async function expectLeadNotified(page: Page, url: string): Promise<void> {
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  await sendRegistration(url, {
    email: 'mo.ahmed@mail.example',
    full_name: 'Mo Ahmed',
    track: 'Electronics',
    session: session.id,
  })
  try {
    // A workflow tells the workshop lead about each new registration
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).some(
            (run) => run.automationName === 'notify-lead' && run.status === 'completed'
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await removeRegistrations(page.request, url, 'mo.ahmed@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-077 — AUT-02 */
async function expectSentFromTheMakerspace(page: Page, url: string): Promise<void> {
  const email = mailpit.email('ada')
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const sent = await sendRegistration(url, {
    email,
    full_name: 'Ada Osei',
    track: 'Electronics',
    session: session.id,
  })
  try {
    expect(sent.status).toBe(201)
    // The registrant's copy leaves from the makerspace's own address, whatever SMTP_FROM says
    const message = await mailpit.waitForEmail((e) => e.To.some((to) => to.Address === email), {
      timeout: 30_000,
    })
    expect(message.Subject).toBe('Your place at Riverside Makers: Soldering for beginners · 28 Nov')
    expect(message.From.Address).toBe('hello@riverside-makers.example')
    expect(message.From.Name).toBe('Riverside Makers')
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

test.describe('US-TEMPLATE-REGISTRATIONS-005: Notifications of new responses', () => {
  const app = useSeededTemplate(() => mailpit.getSmtpEnv('noreply@sovrium.example'))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-REGISTRATIONS-046: AUT-01 · the template emails the workshop lead each time someone registers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares notify-lead on the form
      // WHEN: a stranger registers for the soldering session
      // THEN: a run of notify-lead completes
      await expectLeadNotified(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-077: AUT-02 · the emails leave from the makerspace, Riverside Makers at hello@riverside-makers.example, whatever sender the mail server names',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template on a mail server whose own sender is noreply@sovrium.example
      // WHEN: Ada registers for the soldering session
      // THEN: her copy comes from Riverside Makers at hello@riverside-makers.example
      await expectSentFromTheMakerspace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-AUT-REGRESSION: the team hears of each new response',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-046: the workshop lead notified', async () => {
        await expectLeadNotified(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-077: the sender of the emails', async () => {
        await expectSentFromTheMakerspace(page, app.url())
      })
    }
  )
})
