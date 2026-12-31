/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import { ARI, LOU, apiAs, listRecords, signIn, useSeededTemplate } from './birch'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: AI steps, agents and chat (area AI)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-012)
 * Rows: docs/user-stories/template-apps/automations/stories.md, AI-01 to AI-06
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 *
 * The app boots against the E2E AI mock (`ai.getEnv()`), never a real provider.
 */

const ai = new AiTestHelper()

/**
 * The shop's own website, the one site the operator lets show the help chat.
 * It is served by `page.route` on a host the app does not answer on, so to the
 * browser it is another site than the app, as the real shop is.
 */
const SHOP_SITE = 'http://localhost:4795'

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-081 — AI-02 */
async function expectDigestSummarised(page: Page, url: string): Promise<void> {
  await ai.seedResponse('orders', 'A quiet day: two web-shop orders, nothing to chase.')
  const before = new Set((await listRecords(page.request, url, 'digests')).map((d) => d.id))
  const run = await page.request.post(`${url}/api/automations/morning-digest/trigger`, {
    data: {},
  })
  expect(run.status()).toBeLessThan(300)
  try {
    // The digest it keeps carries a one-line summary the AI step wrote
    const digest = (await listRecords(page.request, url, 'digests')).find((d) => !before.has(d.id))
    expect(String(digest?.fields['summary'] ?? '')).toContain('A quiet day')
  } finally {
    for (const digest of (await listRecords(page.request, url, 'digests')).filter(
      (d) => !before.has(d.id)
    )) {
      await page.request.delete(`${url}/api/tables/digests/records/${digest.id}`)
    }
  }
}

/** APP-TEMPLATE-AUTOMATIONS-082 — AI-03 */
async function expectOrdersAgentDeclared(page: Page, url: string): Promise<void> {
  // An agent of the app that reads the orders to answer
  const agents = (await (await page.request.get(`${url}/api/admin/agents`)).json()) as {
    items: readonly { name: string; isSystem?: boolean }[]
  }
  expect(agents.items.filter((a) => a.isSystem !== true).map((a) => a.name)).toContain(
    'orders-assistant'
  )
}

/** APP-TEMPLATE-AUTOMATIONS-083 — AI-04 */
async function expectAssistantAnswers(page: Page, url: string): Promise<void> {
  await ai.seedResponse('to pack', 'Four orders are waiting to be packed, BC-1041 to BC-1044.')
  await page.goto(`${url}/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await chat.getByTestId('chat-input').fill('Which orders are still to pack?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('Four orders are waiting', {
    timeout: 30_000,
  })
}

/** APP-TEMPLATE-AUTOMATIONS-096 — AI-04 */
async function expectHelpChatOnShopSite(browser: Browser, url: string): Promise<void> {
  expect(new URL(url).hostname).not.toBe(new URL(SHOP_SITE).hostname)
  // The agent's prompt names orders too, so an earlier step's answer about orders must not reply
  await ai.clearResponses()
  await ai.seedResponse(
    'return',
    'You can return a parcel within 30 days, unused, by replying to the shipping email.'
  )
  // A visitor of the shop: no account, no session of the app
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    await page.route(`${SHOP_SITE}/**`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Birch &amp; Co shop</title></head>
<body><h1>Paper goods</h1>
<script src="${url}/agents/embed.js" data-sovrium-agent="shop-help"></script></body></html>`,
      })
    )
    await page.goto(`${SHOP_SITE}/delivery`)

    // The script draws the chat button, which opens the widget with its greeting
    await page.getByRole('button', { name: 'Ask Birch & Co' }).click()
    const widget = page.frameLocator('iframe[data-sovrium-agent="shop-help"]')
    await expect(
      widget.getByText('Hello. Ask me about delivery, returns or stocking Birch & Co.')
    ).toBeVisible()

    // She asks how to return a parcel and reads the answer
    await widget.getByLabel('Message').fill('How do I return a parcel?')
    await widget.getByRole('button', { name: 'Send' }).click()
    await expect(widget.getByText('You can return a parcel within 30 days')).toBeVisible()
  } finally {
    await visitor.close()
  }
}

/** Noa, the packer the seed adds as a viewer. */
const NOA = 'noa.levi@birchandco.example'

/** A line of the orders assistant's prompt, which the team alone may read back. */
const ASSISTANT_PROMPT = 'You are the assistant of Birch & Co'

/** APP-TEMPLATE-AUTOMATIONS-102 — AI-03 */
async function expectAssistantForTheTeamOnly(url: string): Promise<void> {
  // Noa, a viewer, is answered 404 by the orders assistant, as if it were not there
  const noa = await apiAs(url, NOA)
  try {
    const asked = await noa.post(`${url}/api/agents/orders-assistant/chat`, {
      data: { message: 'Which orders failed this week?' },
    })
    expect(asked.status()).toBe(404)
    // Reading the agents back, she sees only the public shop chat, never the assistant's prompt
    const listed = await noa.get(`${url}/api/agents`)
    expect(listed.status()).toBe(200)
    const body = await listed.text()
    expect((JSON.parse(body) as readonly { readonly name: string }[]).map((a) => a.name)).toEqual([
      'shop-help',
    ])
    expect(body).not.toContain(ASSISTANT_PROMPT)
  } finally {
    await noa.dispose()
  }

  // Signed out, the agents are not listed at all
  const signedOut = await fetch(`${url}/api/agents`)
  expect(signedOut.status).toBe(404)
  expect(await signedOut.text()).not.toContain(ASSISTANT_PROMPT)

  // Ari, a member, talks to the assistant and reads its answer
  // The agent's prompt names orders too, so an earlier step's answer about orders must not reply
  await ai.clearResponses()
  await ai.seedResponse('packed', 'Three orders are Packed, ready to ship.')
  const ari = await apiAs(url, ARI)
  try {
    const asked = await ari.post(`${url}/api/agents/orders-assistant/chat`, {
      data: { message: 'How many orders are packed?' },
    })
    expect(asked.status()).toBe(200)
    expect(((await asked.json()) as { readonly reply?: string }).reply).toContain(
      'Three orders are Packed'
    )
    const listed = (await (await ari.get(`${url}/api/agents`)).json()) as readonly {
      readonly name: string
    }[]
    expect(listed.map((a) => a.name)).toContain('orders-assistant')
  } finally {
    await ari.dispose()
  }
}

test.describe('US-TEMPLATE-AUTOMATIONS-012: AI steps, agents and chat', () => {
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    SOVRIUM_AGENT_EMBED_ORIGINS: SHOP_SITE,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-081: AI-02 · the template adds an AI step to morning-digest that writes a one-line summary of the day into the digest',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where digests carry a summary and morning-digest an AI step
      // WHEN: Lou runs the digest by hand
      // THEN: the new digest holds the summary the AI wrote
      await expectDigestSummarised(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-082: AI-03 · the template adds an orders-assistant agent that reads the orders to answer the team',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the agent with the orders table as its tool
      // WHEN: Lou lists the agents of the app
      // THEN: orders-assistant is one of them
      await expectOrdersAgentDeclared(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-083: AI-04 · the template adds an Assistant page where the team asks questions about the orders',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /assistant with an ai-chat over the orders
      // WHEN: Lou asks which orders are still to pack
      // THEN: the chat answers with the words the AI wrote
      await expectAssistantAnswers(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-096: AI-04 · the shop website shows the shop-help chat from its script, and a visitor with no account asks how to return a parcel and reads the answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template with SOVRIUM_AGENT_EMBED_ORIGINS naming the shop site, whose page loads /agents/embed.js for shop-help
      // WHEN: a visitor with no session presses Ask Birch & Co and asks how to return a parcel
      // THEN: the widget shows the agent's greeting, then the answer the AI wrote
      await expectHelpChatOnShopSite(browser, app.url())
    }
  )

  test(
    "APP-TEMPLATE-AUTOMATIONS-102: AI-03 · the orders assistant is the team's: a viewer is answered 404 by it and reads back only the public shop chat, a signed-out caller lists no agent, and a member talks to it",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: orders-assistant open to admin and member, shop-help open to all
      // WHEN: Noa (viewer) asks the assistant and lists the agents, a signed-out caller lists them, and Ari (member) asks the assistant
      // THEN: Noa gets 404 and sees only shop-help with no assistant prompt, the signed-out caller gets 404, and Ari reads the assistant's answer
      await expectAssistantForTheTeamOnly(app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-AI-REGRESSION: the AI steps, the agent and the chat answer about the orders',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-083: the assistant', async () => {
        await expectAssistantAnswers(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-081: the digest summary', async () => {
        await expectDigestSummarised(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-082: the orders agent', async () => {
        await expectOrdersAgentDeclared(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-102: the assistant is for the team only', async () => {
        await expectAssistantForTheTeamOnly(url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-096: the shop-help chat on the shop website', async () => {
        await expectHelpChatOnShopSite(browser, url)
      })
    }
  )
})
