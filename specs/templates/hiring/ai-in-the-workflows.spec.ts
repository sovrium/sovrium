/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  applicationFields,
  createRecord,
  listRecords,
  removeApplication,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: AI in the workflows (area AI)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-011)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, AI-01 and AI-02
 *
 * AI-01 (an AI that builds the form) is out of scope by product design. AI-02's
 * criterion asserts what the template does, and the regression folds it. The app boots
 * against the E2E AI mock (`ai.getEnv()`), never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-094 — AI-02 */
async function expectApplicationSummarised(page: Page, url: string): Promise<void> {
  await ai.seedResponse(
    'Summarise this application',
    'Weekend barista, no café experience yet; available on Saturdays and Sundays.'
  )
  const email = 'ana.ribeiro@mailbox.example'
  try {
    await createRecord(
      page.request,
      url,
      'application_responses',
      applicationFields(email, { full_name: 'Ana Ribeiro' })
    )
    // The AI step writes a short summary of the application into the candidate's notes
    await expect
      .poll(
        async () =>
          String(
            (await listRecords(page.request, url, 'candidates')).find(
              (r) => r.fields['email'] === email
            )?.fields['notes'] ?? ''
          ),
        { timeout: 30_000 }
      )
      .toContain('Weekend barista')
  } finally {
    await removeApplication(page.request, url, email)
  }
}

test.describe('US-TEMPLATE-HIRING-011: AI in the workflows', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-094: AI-02 · the template has an AI step write a short summary of each application into the notes of its candidate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose add-candidate automation runs an AI step
      // WHEN: Ana Ribeiro applies
      // THEN: her candidate's notes hold the summary the AI wrote
      await expectApplicationSummarised(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-AI-REGRESSION: the AI step summarises each application as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-HIRING-094: the application summary', async () => {
        await expectApplicationSummarised(page, app.url())
      })
    }
  )
})
