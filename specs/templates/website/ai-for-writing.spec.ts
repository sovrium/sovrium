/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  MINA,
  dataGrid,
  expectDrawerToShow,
  openedDrawer,
  recordBy,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: AI for writing (area AI)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-012)
 * Rows: docs/user-stories/template-apps/website/stories.md, AI-01 to AI-04
 *
 * A criterion the template meets runs as a test, and the regression folds those
 * criteria; one the template does not meet yet stays `test.fixme`, a `host` row
 * among them (no template can wire it, DEC-1564), and is not in the regression.
 *
 * The app boots against the E2E AI mock (`ai.getEnv()`), never a real provider.
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** A translatable field's English text, whether the API answers it as text or per language. */
function englishOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value !== null && typeof value === 'object' && 'en' in value) return String(value.en)
  return ''
}

/** APP-TEMPLATE-WEBSITE-077 — AI-02 */
async function expectSummaryDrafted(page: Page, url: string): Promise<void> {
  await ai.seedResponse('pricing page', 'Four pricing changes, and the one that cost us trust.')
  const post = await recordBy(page.request, url, 'posts', ['slug', 'pricing-page'])
  try {
    // Mina opens the draft in its sheet and presses Draft summary
    await page.goto(`${url}/admin/posts`)
    await rowOpener(dataGrid(page), 'title', 'What we learned redesigning a pricing page').click()
    const sheet = openedDrawer(page)
    await expectDrawerToShow(sheet, 'What we learned redesigning a pricing page')
    await sheet.getByRole('button', { name: 'Draft summary' }).click()

    // The run writes the summary the AI wrote from the body to the post
    await expect
      .poll(
        async () =>
          englishOf(
            (await recordBy(page.request, url, 'posts', ['slug', 'pricing-page'])).fields['summary']
          ),
        { timeout: 30_000 }
      )
      .toBe('Four pricing changes, and the one that cost us trust.')

    // The sheet still shows the summary it opened with (the engine does not redraw an open
    // sheet after a button's run); opened again from the grid, it shows the new one
    await page.goto(`${url}/admin/posts`)
    await rowOpener(dataGrid(page), 'title', 'What we learned redesigning a pricing page').click()
    await expectDrawerToShow(
      openedDrawer(page),
      'Four pricing changes, and the one that cost us trust.'
    )
  } finally {
    await page.request.patch(`${url}/api/tables/posts/records/${post.id}`, {
      data: { fields: { summary: englishOf(post.fields['summary']) } },
    })
  }
}

/** APP-TEMPLATE-WEBSITE-078 — AI-03 */
async function expectAssistantAnswers(page: Page, url: string): Promise<void> {
  await ai.seedResponse('schedule', 'Set its status to Scheduled and pick a publish date.')
  await page.goto(`${url}/admin/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await chat.getByTestId('chat-input').fill('How do I schedule a post?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('pick a publish date')
}

test.describe('US-TEMPLATE-WEBSITE-012: AI for writing', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    "APP-TEMPLATE-WEBSITE-077: AI-02 · Draft summary in a post's sheet writes the post's summary with AI from its body",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the pricing page draft, the AI mock answering a summary
      // WHEN: Mina opens it in the Posts sheet and presses Draft summary
      // THEN: the post keeps the summary the AI wrote, and the sheet opened again shows it
      await expectSummaryDrafted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-078: AI-03 · the template adds an Assistant page behind the sign-in where the team asks how to do something on the site',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /admin/assistant with an ai-chat
      // WHEN: Mina asks how to schedule a post
      // THEN: the chat answers with the words the AI wrote
      await expectAssistantAnswers(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-AI-REGRESSION: the AI help the template wires for writing',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-077: a drafted summary', async () => {
        await expectSummaryDrafted(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-078: the assistant', async () => {
        await expectAssistantAnswers(page, url)
      })
    }
  )
})
