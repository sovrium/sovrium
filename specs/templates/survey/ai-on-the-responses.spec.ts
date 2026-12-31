/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { IRIS, pressUntilOpen, signIn, useSeededTemplate } from './northlight'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: AI on the responses (area AI)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-010)
 * Rows: docs/user-stories/template-apps/survey/stories.md, AI-01 to AI-05
 *
 * AI-01 (an AI that builds the form) is out of scope by product design; AI-02, AI-04 and AI-05
 * need a capability. The criterion of AI-03 asserts what the template does, and the regression
 * replays it. The app boots against the E2E AI mock.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-074 — AI-03 */
async function expectInsights(page: Page, url: string): Promise<void> {
  const summary =
    'Most teams talk to users monthly; recruiting participants is the pain named most often.'
  const question = 'Which role finds recruiting hardest?'
  // The question first: the mock answers with the first seed a request contains, and both
  // requests carry the rows, sent by field name
  await ai.seedResponse(question, 'Product designers name recruiting most often.')
  await ai.seedResponse('biggest_pain', summary)
  // The Responses page summarises the rows Iris may read and export, from one button
  await page.goto(`${url}/research_survey_responses`)
  // Pressed until its panel opens: a press before the island has mounted does nothing
  await pressUntilOpen(
    page.getByRole('button', { name: 'Summarise the responses' }),
    page.getByRole('region', { name: 'Summary' })
  )
  // The answer streams in from the model, which can be slow on a loaded machine
  await expect(page.getByText(summary)).toBeVisible({ timeout: 30_000 })
  // And a question about the same rows is answered there
  const asked = await page.request.post(`${url}/api/ai/summaries`, {
    data: {
      table: 'research_survey_responses',
      view: 'all_responses',
      agent: 'insights',
      question,
    },
  })
  expect(asked.status()).toBe(200)
  expect(((await asked.json()) as { text?: string }).text).toContain('Product designers')
}

test.describe('US-TEMPLATE-SURVEY-010: AI on the responses', () => {
  // One worker for the file: the AI mock is shared by every worker of the run, and two
  // workers seeding it at once answer each other's summaries
  test.describe.configure({ mode: 'serial' })

  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-074: AI-03 · the template adds a Summarise the responses button to the Responses page, an agent writing a summary of the responses Iris may read and answering a question about the same rows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted against the AI mock, where the Responses page declares an openAiSummary button with the insights agent
      // WHEN: Iris presses it, then asks which role finds recruiting hardest
      // THEN: the summary on the page, and the question answered from the same rows
      await expectInsights(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-AI-REGRESSION: the AI reads the responses as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-SURVEY-074: the insights', async () => {
        await expectInsights(page, app.url())
      })
    }
  )
})
