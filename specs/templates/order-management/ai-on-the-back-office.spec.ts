/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templatePath } from '@/specs/fixtures/templates'
import {
  JO,
  NINA,
  ROSA,
  THEO,
  apiAs,
  fileRefund,
  dataGrid,
  recordBy,
  recordRows,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
  withdrawRefund,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: AI on the back office (area AI)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-011)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, AI-01 to AI-06
 *
 * Every criterion asserts what the template does with AI, and the regression
 * folds them all, one step each.
 *
 * The app boots with the AI mock as its provider, so the criteria run without a model.
 */

const ai = new AiTestHelper()

/** The support desk agent as its readback serves it to an admin: role, prompt, tools, limits. */
const AGENT = 'support-desk'

async function agentReadback(url: string): Promise<Record<string, unknown>> {
  const response = await (await apiAs(url, ROSA)).get(`/api/agents/${AGENT}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as Record<string, unknown>
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-094 — AI-02 */
async function expectSummaryInTheDrawer(page: Page, url: string): Promise<void> {
  const reason = 'The walnut sideboard arrived with one hinge torn out of the door frame'
  const line = 'Sideboard door hinge torn out on arrival.'
  await ai.seedResponse('walnut sideboard', line)
  const id = await fileRefund(url, THEO, { order: 'AP-1047', amount: 140, reason })
  try {
    // The refund approval's AI step writes the model's one-line summary on the request
    const rosa = await apiAs(url, ROSA)
    await expect
      .poll(async () => (await recordBy(rosa, 'refunds', ['reason', reason])).fields['summary'], {
        timeout: 20_000,
      })
      .toBe(line)
    // and the request's drawer shows it under Summary
    await signIn(page, url, ROSA)
    await page.goto(`${url}/refunds`)
    await recordRows(dataGrid(page))
      .filter({ hasText: reason })
      .first()
      .locator('td')
      .first()
      .click()
    const drawer = page.getByRole('dialog').last()
    await expect(drawer).toContainText('Summary')
    await expect
      .poll(async () =>
        drawer.evaluate((root) =>
          [
            root.textContent ?? '',
            ...Array.from(root.querySelectorAll('input, textarea')).map(
              (field) => (field as HTMLInputElement).value
            ),
          ].join(' ')
        )
      )
      .toContain(line)
  } finally {
    await withdrawRefund(url, { id, reason, order: 'AP-1047' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-095 — AI-03 */
async function expectSupportAgent(url: string): Promise<void> {
  // The support desk is listed, works as ops and reads the customers and the orders
  const listed = await (await apiAs(url, ROSA)).get('/api/agents')
  expect(JSON.stringify(await listed.json())).toContain(AGENT)
  const agent = await agentReadback(url)
  expect(agent['role']).toBe('ops')
  const tools = agent['tools'] as { tables?: readonly string[] } | undefined
  expect(tools?.tables).toEqual(expect.arrayContaining(['customers', 'orders']))
  expect(String(agent['systemPrompt'])).toContain('AP-1042')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-096 — AI-04 */
async function expectAgentLimitsAndLog(page: Page, url: string): Promise<void> {
  // Its limits: twenty actions a minute, 200,000 tokens a day
  const limits = (await agentReadback(url))['limits'] as Record<string, unknown>
  expect(limits['maxActionsPerMinute']).toBe(20)
  expect(limits['maxTokensPerDay']).toBe(200_000)
  // and an allowance per member, 20,000 tokens a month, 60,000 for an admin
  const allowance = async (email: string) =>
    (await (await apiAs(url, email)).get(`/api/agents/${AGENT}/usage/me`)).json() as Promise<{
      period?: string
      tokensAllowed?: number
    }>
  expect(await allowance(THEO)).toMatchObject({ period: 'month', tokensAllowed: 20_000 })
  expect(await allowance(ROSA)).toMatchObject({ period: 'month', tokensAllowed: 60_000 })
  // Its conversations are kept for the admin in the console
  await signIn(page, url, ROSA)
  const response = await page.goto(`${url}/_admin/conversations/${AGENT}`)
  expect(response?.status()).toBe(200)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-097 — AI-05 */
async function expectReturnPolicyKnowledge(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  // The agent declares the return policy as a knowledge document
  const config = (await (await rosa.get(`/api/ai/agents/${AGENT}/config`)).json()) as {
    knowledge?: { documents?: readonly { path: string; label?: string }[] }
  }
  expect(config.knowledge?.documents).toEqual([
    { path: '/knowledge/return-policy.md', label: 'Return policy' },
  ])
  // and the document is found where the template ships it
  const status = await rosa.get('/api/ai/rag/status')
  expect(status.status()).toBe(200)
  expect(JSON.stringify(await status.json())).toContain('return-policy.md')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-098 — AI-06 */
async function expectAssistantPage(page: Page, url: string): Promise<void> {
  // The scaffold names the AI provider, its key and its model for the operator to set
  const { env } = await scaffoldNotes()
  for (const variable of ['AI_PROVIDER', 'AI_API_KEY', 'AI_MODEL']) {
    expect(env, variable).toMatch(new RegExp(`^# ${variable}=`, 'm'))
  }
  // Ops chat with the support agent on Assistant
  await signIn(page, url, THEO)
  const response = await page.goto(`${url}/assistant`)
  expect(response?.status()).toBe(200)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await expect(chat).toBeVisible()
  await expect(chat.getByRole('textbox')).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-124 — AI-03 */
async function expectSupportDeskForTheTeamOnly(url: string): Promise<void> {
  // The team that may start it finds the support agent
  const theo = await apiAs(url, THEO)
  const listed = await theo.get('/api/agents')
  expect(listed.status()).toBe(200)
  expect(JSON.stringify(await listed.json())).toContain('support-desk')
  expect((await theo.get('/api/agents/support-desk')).status()).toBe(200)
  // A viewer and a customer contact neither find it nor read its instructions
  for (const email of [NINA, JO]) {
    const other = await apiAs(url, email)
    const list = await other.get('/api/agents')
    if (list.status() === 200) {
      expect(JSON.stringify(await list.json()), email).not.toContain('support-desk')
    } else {
      expect(list.status(), email).toBe(404)
    }
    expect((await other.get('/api/agents/support-desk')).status(), email).toBe(404)
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-011: AI on the back office', () => {
  // The return policy is discovered in AI_KNOWLEDGE_DIR, ./knowledge from where the server
  // runs: the scaffold's own folder in normal use, the template's folder here
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    AI_KNOWLEDGE_DIR: templatePath('order-management', 'knowledge'),
  }))

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-094: AI-02 · the refund approval asks a model for a one-line summary of each new request, and the request drawer shows it under Summary',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the refund approval's AI step, a model answering through the mock
      // WHEN: Theo files a request on AP-1047 and Rosa opens it on Refund requests
      // THEN: the request holds the model's line as its summary, and its drawer shows it
      await expectSummaryInTheDrawer(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-095: AI-03 · the support desk agent is listed, works as ops and reads the customers and the orders',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: support-desk as the template declares it
      // WHEN: Rosa lists the agents and reads support-desk
      // THEN: it is listed, its role is ops, its tools read customers and orders, and its prompt cites orders by reference
      await expectSupportAgent(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-096: AI-04 · the support desk is capped at twenty actions a minute and 200000 tokens a day, with a monthly allowance per member, and its conversations are kept for the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: support-desk with its limits
      // WHEN: Rosa reads its limits, Theo and Rosa their own allowance, and Rosa opens its conversations
      // THEN: 20 actions a minute and 200000 tokens a day, 20000 tokens a month for ops and 60000 for an admin, and the conversations page opens
      await expectAgentLimitsAndLog(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-097: AI-05 · the support desk answers from the return policy, a knowledge document the template ships',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: support-desk and knowledge/return-policy.md
      // WHEN: Rosa reads the agent's knowledge and the documents discovered
      // THEN: it declares the return policy, and the document is found
      await expectReturnPolicyKnowledge(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-098: AI-06 · ops chat with the support agent on Assistant, and the scaffold names the AI provider, its key and its model for the operator to set',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's Assistant page and its scaffold notes
      // WHEN: the .env.example is read and Theo opens Assistant
      // THEN: AI_PROVIDER, AI_API_KEY and AI_MODEL are named, and the chat is drawn with its message box
      await expectAssistantPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-124: AI-03 · only admin, finance and ops find the support agent and read its instructions, a viewer and a customer contact neither list it nor read it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: support-desk, which admin, finance and ops may start
      // WHEN: Theo, Nina and Jo list the agents and ask for support-desk
      // THEN: Theo finds and reads it, Nina and Jo find no such agent
      await expectSupportDeskForTheTeamOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-AI-REGRESSION: AI on the back office as the template uses it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-095: the support desk agent is listed, works as ops and reads the customers and the orders', async () => {
        await expectSupportAgent(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-124: only admin, finance and ops find the support agent and read its instructions, a viewer and a customer contact neither list it nor read it', async () => {
        await expectSupportDeskForTheTeamOnly(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-096: the support desk is capped at twenty actions a minute and 200000 tokens a day, with a monthly allowance per member, and its conversations are kept for the admin', async () => {
        await expectAgentLimitsAndLog(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-094: the refund approval asks a model for a one-line summary of each new request, and the request drawer shows it under Summary', async () => {
        await expectSummaryInTheDrawer(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-098: ops chat with the support agent on Assistant, and the scaffold names the AI provider, its key and its model for the operator to set', async () => {
        await expectAssistantPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-097: the support desk answers from the return policy, a knowledge document the template ships', async () => {
        await expectReturnPolicyKnowledge(app.url())
      })
    }
  )
})
