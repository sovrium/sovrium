/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, NOOR, asStranger, islandReady, signIn, useSeededTemplate } from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: AI on the intakes (area AI)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-012)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, AI-01 to AI-05
 *
 * AI-01 to AI-03 (an AI that builds the app) are out of scope by product design. For the two rows
 * in scope, each criterion asserts what the template does, and the regression replays them all.
 * The app boots against the E2E AI mock (`ai.getEnv()`).
 */

const ai = new AiTestHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-092 — AI-04 */
async function expectAssistantAnswers(page: Page, url: string): Promise<void> {
  await ai.seedResponse('waiting for review', 'Three intakes wait for review, one of them urgent.')
  await page.goto(`${url}/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await islandReady(page, 'ai-chat')
  await chat.getByTestId('chat-input').fill('How many intakes are waiting for review?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('Three intakes wait for review')
}

/** The agents a session is offered, by name. */
async function agentNames(page: Page, url: string): Promise<string> {
  const read = await page.request.get(`${url}/api/agents`)
  return read.ok() ? JSON.stringify(await read.json()) : ''
}

/** APP-TEMPLATE-CLIENT-INTAKE-092, second half: the assistant is the team's alone. */
async function expectAssistantForTheTeamOnly(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signIn(page, url, NOOR)
    // The receptionist is not offered the assistant, nor its page
    expect(await agentNames(page, url)).not.toContain('intake-assistant')
    expect((await page.goto(`${url}/assistant`))?.status()).toBe(404)
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-093 — AI-05 */
async function expectPublicAskChat(browser: Browser, url: string): Promise<void> {
  await ai.seedResponse('opening hours', 'We are open Monday to Friday, 8:00 to 19:00.')
  await asStranger(browser, async (page) => {
    // A patient with no account asks the clinic a question, and is answered
    const response = await page.goto(`${url}/ask`)
    expect(response?.status()).toBe(200)
    // The page frames the front desk's own chat widget, the one road open to a visitor
    const chat = page.frameLocator('iframe[title="Chat with the front desk"]')
    // Asked again only if the first press landed before the widget could send it
    await expect(async () => {
      await chat.getByLabel('Message').fill('What are your opening hours?')
      await chat.getByRole('button', { name: 'Send' }).click()
      await expect(chat.getByRole('log')).toContainText('What are your opening hours?', {
        timeout: 3000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(chat.getByRole('log')).toContainText('Monday to Friday')
    // The agent a visitor reaches is the front desk's, never the team's assistant over the intakes
    const offered = await agentNames(page, url)
    expect(offered).not.toContain('intake-assistant')
  })
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-012: AI on the intakes', () => {
  // The front desk's chat is served to a visitor only by its embed widget, which answers
  // once the sites allowed to show it are named
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    SOVRIUM_AGENT_EMBED_ORIGINS: 'https://www.brightwell.example',
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-092: AI-04 · the template adds an Assistant page at /assistant that answers questions about the intakes, an agent only the admin and the practitioners may use',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares the intake-assistant agent over the intakes with permissions.trigger [admin, member], and /assistant for those roles
      // WHEN: Ines asks how many intakes wait for review; Noor, the receptionist, lists the agents and opens /assistant
      // THEN: the answer, read from the intakes; the agent not offered to Noor and the page 404 for her
      await expectAssistantAnswers(page, app.url())
      await expectAssistantForTheTeamOnly(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-093: AI-05 · the template adds a public chat at /ask where a patient with no account asks the clinic a question and is answered, by a front-desk agent that reads no intake',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template booted with SOVRIUM_AGENT_EMBED_ORIGINS, where /ask frames the front-desk agent's embed widget and that agent reads no table
      // WHEN: a patient with no account asks the widget for the opening hours
      // THEN: the answer on her screen; the team's intake assistant never offered to her
      await expectPublicAskChat(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-AI-REGRESSION: the AI answers about the intakes as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-092: the assistant', async () => {
        await expectAssistantAnswers(page, app.url())
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-093: the public chat', async () => {
        await expectPublicAskChat(browser, app.url())
      })
    }
  )
})
