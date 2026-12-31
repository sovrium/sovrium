/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, apiAs, listRecords, signIn, useSeededTemplate } from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: AI on the requests (area AI)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-010)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, AI-02 to AI-04
 *
 * The two rows in scope with a criterion are wired: each asserts what the
 * template does, and the regression folds them. The app boots against the E2E AI mock, never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** The summary the AI mock writes of the time-off responses. */
const TIME_OFF_SUMMARY =
  'Six time-off requests: two still wait for a decision, one was declined for the audit week.'

/** APP-TEMPLATE-STAFF-REQUESTS-048 — AI-02 */
async function expectInsightsOverTheResponses(page: Page, url: string): Promise<void> {
  // Ines asks for a summary of the time-off responses from their page
  await ai.seedResponse('The audit runs that week.', TIME_OFF_SUMMARY)
  await page.goto(`${url}/time_off_responses`)
  // Pressed until its Summary panel opens: a press before the island has mounted does nothing
  const button = page.getByRole('button', { name: 'Summarise the requests' })
  const panel = page.getByRole('region', { name: 'Summary' })
  await expect(async () => {
    if (!(await panel.isVisible())) await button.click({ timeout: 2000 })
    await expect(panel).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  // The model's answer can take a while on a loaded machine
  await expect(page.getByText(TIME_OFF_SUMMARY)).toBeVisible({ timeout: 30_000 })
  // The model was sent the responses she reads, the declined one among them
  const sent = (await ai.getLastRequest())?.messages?.map((m) => m.content).join('\n') ?? ''
  expect(sent).toContain('The audit runs that week.')
  // She asks a question about the same responses and reads the answer. The question's
  // request carries the same rows, and the mock answers by the first seed a request
  // contains, so the summary's seed is cleared first
  const question = 'Which team asked for the most days?'
  await ai.clearResponses()
  await ai.seedResponse(question, 'Engineering asked for the most days this month.')
  const answered = await page.request.post(`${url}/api/ai/summaries`, {
    data: {
      table: 'time_off_responses',
      view: 'time_off_all_requests',
      agent: 'desk-insights',
      question,
    },
  })
  expect(answered.status()).toBe(200)
  expect(((await answered.json()) as { readonly text?: string }).text).toBe(
    'Engineering asked for the most days this month.'
  )
}

/** The four graded questions of the onboarding check, by name. */
const GRADED_QUESTIONS = ['client_files', 'new_laptop', 'old_laptop', 'who_approves']

/** APP-TEMPLATE-STAFF-REQUESTS-061 — AI-03 */
async function expectCheckExplanations(url: string): Promise<void> {
  const api = await apiAs(url, INES)
  try {
    const rows = await listRecords(api, url, 'onboarding_check_explanations')
    // One explanation per graded question, written for the manager to keep
    expect(rows.map((row) => row.fields['question']).sort()).toEqual(GRADED_QUESTIONS)
    for (const row of rows) {
      expect(String(row.fields['explanation'] ?? '').length).toBeGreaterThan(20)
    }
    // The seed keeps the explanation of who approves time off; the others wait as drafts
    const kept = rows.filter((row) => row.fields['kept'] === true)
    expect(kept.map((row) => row.fields['question'])).toEqual(['who_approves'])
  } finally {
    await api.dispose()
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-010: AI on the requests', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-048: AI-02 · the template adds Summarise the requests to the time-off responses, writing a summary of the responses on the page, and answers a question about the same responses',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the time-off page carries an openAiSummary button over the All requests view with the desk-insights agent
      // WHEN: Ines presses Summarise the requests, then asks which team asked for the most days
      // THEN: the summary is shown, the model was sent the responses she reads, and her question is answered
      await expectInsightsOverTheResponses(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-061: AI-03 · the template keeps an explanation of each right answer of the onboarding check in a table an AI step drafts into, and publishes only the ones the manager keeps',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the onboarding check is a quiz reading its explanations table
      // WHEN: Ines lists the explanations
      // THEN: each graded question has one, and only the seeded kept one is published
      await expectCheckExplanations(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-AI-REGRESSION: the manager asks the AI about the requests',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-048: the summary of the responses', async () => {
        await expectInsightsOverTheResponses(page, app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-061: the check explanations', async () => {
        await expectCheckExplanations(app.url())
      })
    }
  )
})
