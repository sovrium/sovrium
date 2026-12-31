/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { SAM, signIn, useSeededTemplate } from './riverside'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: summaries with AI (area AI)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-010)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, AI-02
 *
 * The one row of this area in scope asserts what the template does, and the regression replays it.
 * The app boots against the E2E AI mock, never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-056 — AI-02 */
async function expectNotesSummarised(page: Page, url: string): Promise<void> {
  await ai.seedResponse(
    'accessibility',
    'Two notes: face Tomasz when you explain, and a seat for Marcus.'
  )
  await page.goto(`${url}/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await chat.getByTestId('chat-input').fill('Summarise the accessibility notes')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('face Tomasz when you explain')
}

test.describe('US-TEMPLATE-REGISTRATIONS-010: Summaries with AI', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-REGISTRATIONS-056: AI-02 · the template adds an Assistant page where the team asks for a summary of the open answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /assistant with an ai-chat over the registrations
      // WHEN: Sam asks for a summary of the accessibility notes
      // THEN: the chat answers with the words the AI wrote
      await expectNotesSummarised(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-AI-REGRESSION: the open answers are summarised for the team',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-056: a summary', async () => {
        await expectNotesSummarised(page, app.url())
      })
    }
  )
})
