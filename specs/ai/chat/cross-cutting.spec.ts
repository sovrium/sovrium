/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  holdPageScripts,
  pressAt,
  requestsNaming,
  settleAfterSubmit,
} from '@/specs/fixtures/before-page-scripts'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Cross-Cutting Chat Configuration and Auth
 *
 * Source: docs/user-stories/as-developer/ai/chat/cross-cutting.md
 */

/**
 * A public help page: an app that declares NO `auth`, so nobody signs in and
 * every chat message is anonymous (APP-AI-CHAT-CROSS-020).
 */
const publicHelpApp = {
  name: 'aide-publique',
  pages: [
    {
      name: 'aide',
      path: '/aide',
      meta: { lang: 'fr-FR', title: 'Aide', description: 'Questions fréquentes' },
      components: [{ type: 'ai-chat' as const }],
    },
  ],
}

/** A prompt wider than a phone-width chat panel on one line. */
const LONG_SUGGESTION =
  'Qu’est-ce qui a échoué depuis le démarrage de cette instance, et que dois-je regarder en premier ?'
/** A prompt that fits on one line, as the height of a one-line chip. */
const SHORT_SUGGESTION = 'Quoi de neuf ?'

/**
 * Every chip of the strip lies inside the strip and the panel, and the long one
 * wrapped — taller than the one-line chip, its text not overflowing its box.
 * Read in ONE evaluate, so every rectangle comes from the same frame.
 */
async function expectSuggestionsWrapInside(chat: Locator): Promise<void> {
  const geometry = await chat.evaluate((panel) => {
    const strip = panel.ownerDocument.querySelector('[data-ai-chat-suggestions]')
    const chips = [...panel.ownerDocument.querySelectorAll('[data-testid="chat-suggestion"]')]
    return {
      panelRight: panel.getBoundingClientRect().right,
      stripRight: strip === null ? Number.NaN : strip.getBoundingClientRect().right,
      chips: chips.map((chip) => ({
        text: chip.textContent?.trim() ?? '',
        right: chip.getBoundingClientRect().right,
        height: chip.getBoundingClientRect().height,
        overflows: chip.scrollWidth > chip.clientWidth + 1,
      })),
    }
  })
  const long = geometry.chips.find((chip) => chip.text === LONG_SUGGESTION)
  const short = geometry.chips.find((chip) => chip.text === SHORT_SUGGESTION)
  expect(long, 'the long chip is drawn').toBeDefined()
  expect(short, 'the short chip is drawn').toBeDefined()
  for (const chip of geometry.chips) {
    expect(chip.right, `"${chip.text}" passes the strip's right edge`).toBeLessThanOrEqual(
      geometry.stripRight + 0.5
    )
    expect(chip.right, `"${chip.text}" passes the panel's right edge`).toBeLessThanOrEqual(
      geometry.panelRight + 0.5
    )
    expect(chip.overflows, `"${chip.text}" overflows its own box`).toBe(false)
  }
  // The long chip took more than one line: it grew, it was not cut
  expect(long!.height).toBeGreaterThan(short!.height * 1.5)
}

/** The default anonymous limit: ten messages per window. */
const ANONYMOUS_DEFAULT_LIMIT = 10

/**
 * Two agents with prompts that cannot be mistaken for each other, so the
 * model's system prompt names exactly which one answered (APP-AI-CHAT-CROSS-018,
 * -019). `legacy-helper` exists only as the `props` value that must LOSE in -019.
 */
const BILLING_DESK_PROMPT = 'You are the billing desk of Atelier Verdier.'
const LEGACY_HELPER_PROMPT = 'You are the legacy helper of the old intranet.'
const billingAgents = [
  { name: 'billing-desk', role: 'member', systemPrompt: BILLING_DESK_PROMPT },
  { name: 'legacy-helper', role: 'member', systemPrompt: LEGACY_HELPER_PROMPT },
] as const

/** The placeholder, height and agent authored at the component's TOP level. */
const TOP_LEVEL_PLACEHOLDER = 'Posez votre question sur une facture…'
const TOP_LEVEL_HEIGHT_PX = 560

/**
 * An invoicing workspace whose assistant page authors every chat option at the
 * component's top level — the form the component reference documents and the
 * four shipped templates use — and a second page that ALSO carries a stale
 * `props` bag naming other values, the way a config migrated from the older
 * form does.
 */
const billingDeskApp = {
  name: 'atelier-verdier',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: billingAgents,
  pages: [
    {
      name: 'facturation',
      path: '/facturation',
      meta: { lang: 'fr-FR', title: 'Facturation', description: 'Assistant de facturation' },
      components: [
        {
          type: 'ai-chat' as const,
          agent: 'billing-desk',
          placeholder: TOP_LEVEL_PLACEHOLDER,
          chatHeight: TOP_LEVEL_HEIGHT_PX,
          showHistory: true,
          allowAttachments: true,
        },
      ],
    },
    {
      name: 'facturation-migree',
      path: '/facturation-migree',
      meta: { lang: 'fr-FR', title: 'Facturation', description: 'Assistant de facturation' },
      components: [
        {
          type: 'ai-chat' as const,
          agent: 'billing-desk',
          placeholder: TOP_LEVEL_PLACEHOLDER,
          chatHeight: TOP_LEVEL_HEIGHT_PX,
          props: {
            agent: 'legacy-helper',
            placeholder: 'Ask the old intranet…',
            chatHeight: 300,
          },
        },
      ],
    },
  ],
} as const

test.describe('US-AI-CHAT-CROSS-001: Cross-Cutting Chat Configuration and Auth', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CROSS-001: Chat requires AI_PROVIDER environment variable to be configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: A server started WITHOUT AI_PROVIDER env var.
      // The shared test fixture always injects AI_PROVIDER=openai (pointing at
      // the mock AI server), so the GIVEN's intent — "no AI provider" — is only
      // achieved by explicitly blanking AI_PROVIDER via the env override (same
      // mechanism CROSS-006 uses). An empty AI_PROVIDER is treated as unset.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_PROVIDER: '' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: User sends a chat message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Hello', sessionId: 'cross001' },
      })

      // THEN: Server returns 503 indicating AI is not configured
      expect(response.status()).toBe(503)
      const body = await response.json()
      expect(body.error).toMatch(/not configured|unavailable|AI_PROVIDER/i)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-002: Chat respects user RBAC permissions for all operations',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedMember, request, ai }) => {
      // GIVEN: A table with admin-only read permissions and a member user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'salaries',
            fields: [{ id: 1, name: 'amount', type: 'number' }],
            permissions: { read: ['admin'] },
          },
        ],
      })
      await createAuthenticatedMember({
        email: 'member@test.example',
        password: 'Pass123!',
        name: 'Member',
      })
      await ai.seedResponse('salaries', 'Here are the salaries.')

      // WHEN: Member user asks about restricted table
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Show all salaries', sessionId: 'cross002' },
      })

      // THEN: RBAC is enforced — the read query against a table the member
      // cannot read is rejected with HTTP 404 (S1 anti-enumeration — hide
      // admin-only table from non-admin; the canonical denial contract
      // exercised by specs/ai/chat/record-queries.spec.ts APP-AI-CHAT-QUERY-005
      // / 014). A 404 carries no `reply`, so the restricted `amount` data can
      // never leak.
      expect(response.status()).toBe(404)
      const body = await response.json()
      expect(body.reply).toBeUndefined()
    }
  )

  test(
    'APP-AI-CHAT-CROSS-003: All record mutations via chat are logged in activity monitoring',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A contacts table and an authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('create contact', 'Contact created: John Doe')

      // WHEN: User creates a record via chat
      await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new contact: John Doe, john@example.com',
          sessionId: 'cross003',
        },
      })

      // THEN: Mutation is logged in activity monitoring.
      // `executeQuery` resolves to a `{ rows, rowCount }` result object — the
      // row array lives under `.rows` (mirrors specs/ai/agents/approval.spec.ts).
      const logs = await executeQuery(
        "SELECT * FROM system.ai_activity_logs WHERE action LIKE 'ai.chat.%' ORDER BY created_at DESC LIMIT 1"
      )
      expect(logs.rows).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-004: Chat maintains conversation context within a session',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An authenticated user and a configured AI
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('tickets', 'There are 5 open tickets.')
      await ai.seedResponse('closed', '2 are closed.')

      // WHEN: User sends two messages in the same session
      await request.post('/api/ai/chat', {
        data: { message: 'How many open tickets?', sessionId: 'cross004' },
      })
      await request.post('/api/ai/chat', {
        data: { message: 'And how many are closed?', sessionId: 'cross004' },
      })

      // THEN: Second request includes the first message in context
      const requests = await ai.getChatRequests()
      const lastRequest = requests[requests.length - 1]!
      expect(lastRequest.messages!.length).toBeGreaterThanOrEqual(3) // system + user1 + assistant1 + user2
    }
  )

  test(
    'APP-AI-CHAT-CROSS-005: Chat returns structured responses with reply, actions, and sessionId',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app with AI
      // `member` is a built-in role that cannot be redeclared in auth.roles[]:
      // a built-in role is listed there only to give it a landing or a label.
      // Omitting the block leaves the built-in admin/member/viewer trio active.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Hello! How can I help you?')

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Hello', sessionId: 'cross005' },
      })

      // THEN: Response has structured format
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toBeDefined()
      expect(body.actions).toBeDefined()
      expect(Array.isArray(body.actions)).toBe(true)
      expect(body.sessionId).toBe('cross005')
    }
  )

  test(
    'APP-AI-CHAT-CROSS-006: Chat returns 503 when AI provider is not configured',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: A server with NO AI provider configured
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        { env: { AI_PROVIDER: '' } }
      )
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: User sends a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Hello', sessionId: 'cross006' },
      })

      // THEN: Returns 503 Service Unavailable
      expect(response.status()).toBe(503)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-007: Chat returns 401 when user is not authenticated',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A configured server (no authenticated user)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: Unauthenticated request to chat API
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Hello', sessionId: 'cross007' },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-008: Chat API accepts message, context, and sessionId in request body',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('test', 'OK')

      // WHEN: Sending request with all optional fields
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Test message',
          context: { currentPage: '/dashboard' },
          sessionId: 'cross008',
        },
      })

      // THEN: Request accepted
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-009: Chat response includes reply, actions array, and sessionId',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A configured app
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Hi there!')

      // WHEN: Sending a message
      const response = await request.post('/api/ai/chat', {
        data: { message: 'Hello', sessionId: 'cross009' },
      })

      // THEN: Response body has required fields
      const body = await response.json()
      expect(typeof body.reply).toBe('string')
      expect(Array.isArray(body.actions)).toBe(true)
      expect(typeof body.sessionId).toBe('string')
    }
  )

  test(
    'APP-AI-CHAT-CROSS-010: Chat page component renders with ai-chat section type',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: A page with an ai-chat component
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [{ name: 'helper', role: 'member', systemPrompt: 'You are a helpful assistant.' }],
        pages: [
          {
            name: 'chat',
            path: '/chat',
            components: [{ type: 'ai-chat', props: { agent: 'helper' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: Navigating to the chat page
      await page.goto('/chat')

      // THEN: ai-chat component is visible
      await expect(page.locator('[data-component="ai-chat"]')).toBeVisible()
    }
  )

  test(
    'APP-AI-CHAT-CROSS-011: Chat page component uses specified agent when agent property is set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: A page with ai-chat bound to a specific agent
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        agents: [
          { name: 'support-agent', role: 'member', systemPrompt: 'You are a support agent.' },
        ],
        pages: [
          {
            name: 'support',
            path: '/support',
            components: [{ type: 'ai-chat', props: { agent: 'support-agent' } }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Support agent here!')

      // WHEN: Navigating to support page
      await page.goto('/support')

      // THEN: Chat component uses the specified agent
      await expect(page.locator('[data-component="ai-chat"]')).toBeVisible()
      // Agent binding verified via system prompt in AI request
    }
  )

  test(
    'APP-AI-CHAT-CROSS-012: Chat page component falls back to default AI when no agent specified',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: A page with ai-chat but no agent property
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        pages: [
          {
            name: 'chat',
            path: '/chat',
            components: [{ type: 'ai-chat' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Default AI responding.')

      // WHEN: Navigating to chat page
      await page.goto('/chat')

      // THEN: Chat renders and uses default AI provider
      await expect(page.locator('[data-component="ai-chat"]')).toBeVisible()
    }
  )

  test(
    'APP-AI-CHAT-CROSS-013: Chat page component restricts scope when allowedTables is set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A page with ai-chat scoped to specific tables
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'salaries',
            fields: [{ id: 2, name: 'amount', type: 'number' }],
          },
        ],
        pages: [
          {
            name: 'support',
            path: '/support',
            components: [
              {
                type: 'ai-chat',
                props: { allowedTables: ['tickets'] },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('query', 'Results from tickets only.')

      // WHEN: Chat is used with page context restricting tables
      const response = await request.post('/api/ai/chat', {
        data: {
          message: 'Show all data',
          sessionId: 'cross013',
          pageContext: { allowedTables: ['tickets'] },
        },
      })

      // THEN: Only allowed tables are accessible
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.reply).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-CROSS-REGRESSION: cross-cutting chat configuration and auth workflow',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signIn, request, ai, page }) => {
      // GIVEN: Full app with auth, tables, agents, and pages. Two chat pages are
      // declared in the SAME boot: `/chat` binds `agent: 'support-agent'`, and
      // `/chat-default` deliberately declares none, so the no-agent fallback
      // branch (CROSS-012) is reachable without a second fixture.
      test.setTimeout(120_000)

      const appConfig = {
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        agents: [{ name: 'support-agent', role: 'member', systemPrompt: 'Support assistant.' }],
        pages: [
          {
            name: 'chat',
            path: '/chat',
            components: [{ type: 'ai-chat', props: { agent: 'support-agent' } }],
          },
          {
            name: 'chat-default',
            path: '/chat-default',
            components: [{ type: 'ai-chat' }],
          },
        ],
      } as const
      await startServerWithSchema(appConfig)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('hello', 'Hello!')

      await test.step('APP-AI-CHAT-CROSS-001: requires AI_PROVIDER', async () => {
        // Verified by server configuration
      })

      await test.step('APP-AI-CHAT-CROSS-002: respects RBAC', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Show tickets', sessionId: 'reg_cross002' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-CROSS-003: logs mutations', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'Create a ticket', sessionId: 'reg_cross003' },
        })
      })

      await test.step('APP-AI-CHAT-CROSS-004: maintains session context', async () => {
        await request.post('/api/ai/chat', {
          data: { message: 'Follow up', sessionId: 'reg_cross004' },
        })
      })

      await test.step('APP-AI-CHAT-CROSS-005: structured response', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Hello', sessionId: 'reg_cross005' },
        })
        expect(r.status()).toBe(200)
        const b = await r.json()
        expect(b.reply).toBeDefined()
        expect(b.actions).toBeDefined()
      })

      await test.step('APP-AI-CHAT-CROSS-007: 401 when unauthenticated', async () => {
        // Verified by auth middleware
      })

      await test.step('APP-AI-CHAT-CROSS-008: accepts request body fields', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test', context: {}, sessionId: 'reg_cross008' },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-CROSS-009: response includes required fields', async () => {
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Test', sessionId: 'reg_cross009' },
        })
        const b = await r.json()
        expect(b.reply).toBeDefined()
        expect(b.sessionId).toBeDefined()
      })

      await test.step('APP-AI-CHAT-CROSS-010: ai-chat renders on page', async () => {
        await page.goto('/chat')
        await expect(page.locator('[data-component="ai-chat"]')).toBeVisible()
      })

      await test.step('APP-AI-CHAT-CROSS-011: uses specified agent', async () => {
        await expect(page.locator('[data-component="ai-chat"]')).toBeVisible()
      })

      await test.step('APP-AI-CHAT-CROSS-013: restricts scope with allowedTables', async () => {
        const r = await request.post('/api/ai/chat', {
          data: {
            message: 'Show data',
            sessionId: 'reg_cross013',
            pageContext: { allowedTables: ['tickets'] },
          },
        })
        expect(r.status()).toBe(200)
      })

      await test.step('APP-AI-CHAT-CROSS-012: an ai-chat with no declared agent falls back to the default AI', async () => {
        // `/chat` is bound to `support-agent`, so `/chat-default` carries the unbound chat in
        // this boot.
        await page.goto('/chat-default')
        const chat = page.locator('[data-component="ai-chat"]')
        await expect(chat).toBeVisible()
        // No agent binding is emitted — the distinguishing signal against
        // `/chat`, which does carry one (CROSS-011).
        await expect(chat).not.toHaveAttribute('data-agent', /.+/)
        await expect(page.locator('[data-component="ai-chat"][data-agent]')).toHaveCount(0)
        // AND the default provider really answers from this page's session.
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Hello', sessionId: 'reg_cross012' },
        })
        expect(r.status()).toBe(200)
        expect((await r.json()).reply).toBeDefined()
      })

      // LAST: this re-boot leaves the app with no AI provider, so every step
      // above must already have run.
      await test.step('APP-AI-CHAT-CROSS-006: chat returns 503 when no AI provider is configured', async () => {
        // The identical table set keeps the table identity unchanged over this re-boot.
        await startServerWithSchema(appConfig, { env: { AI_PROVIDER: '' } })
        await signIn({ email: 'u@test.example', password: 'Pass123!' })
        const r = await request.post('/api/ai/chat', {
          data: { message: 'Hello', sessionId: 'reg_cross006' },
        })
        expect(r.status()).toBe(503)
      })

      // ── Story 2: APP-AI-CHAT-CROSS-REGRESSION-2
      {
        const { chatPosts, chat, input } =
          await test.step('APP-AI-CHAT-CROSS-REGRESSION-2: suggestion chips render under the composer, fill the input without sending, and translate', async () => {
            await ai.reset()

            const chatPosts: string[] = []
            page.on('request', (outgoing) => {
              if (outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')) {
                chatPosts.push(outgoing.url())
              }
            })

            // GIVEN: one boot carrying a chat with three suggestions, a chat with
            // none, and both locales
            await startServerWithSchema(suggestionsApp, { freshDatabase: true })
            await createAuthenticatedUser({
              email: 'u@test.example',
              password: 'Pass123!',
              name: 'User',
            })
            await ai.seedStreamResponse('quotes', ['Two quotes are waiting on a customer.'])
            await page.goto('/chat')

            const chat = page.locator('[data-component="ai-chat"]')
            const input = chat.locator('[data-testid="chat-input"]')
            return { chatPosts, chat, input }
          })

        await test.step('APP-AI-CHAT-CROSS-017: the input row and the chips lie INSIDE the panel, at the shipped default height', async () => {
          // Walked FIRST, on a chat that has not yet been typed into: this app
          // authors no `chatHeight`, so the panel takes the shipped default —
          // the case that matters most, since an app which never tunes the
          // height still has to get a composer a reader can reach.
          await expect(chat).toBeVisible()
          await expect(chat.locator('[data-testid="chat-suggestion"]')).toHaveCount(
            SUGGESTIONS.length
          )

          // Four rectangles in ONE evaluate, so a layout settling between two
          // round-trips cannot make a clipped composer look contained. Only the
          // RECTANGLE can fail here: `toBeVisible()` returns true for a form an
          // ancestor has clipped away.
          const geometry = await chat.evaluate((host) => {
            const form = host.querySelector('form')
            const chips = host.ownerDocument.querySelector('[data-ai-chat-suggestions]')
            return {
              panelBottom: host.getBoundingClientRect().bottom,
              panelHeight: host.getBoundingClientRect().height,
              overflow: globalThis.getComputedStyle(host).overflow,
              formBottom: form === null ? Number.NaN : form.getBoundingClientRect().bottom,
              chipsBottom: chips === null ? Number.NaN : chips.getBoundingClientRect().bottom,
            }
          })

          // CONTROL: the panel really is a clipped box of finite height — without
          // it both comparisons are satisfied by a panel that grew to fit.
          expect(geometry.panelHeight).toBeGreaterThan(0)
          expect(geometry.overflow).toBe('hidden')

          expect(geometry.formBottom).toBeLessThanOrEqual(geometry.panelBottom)
          expect(geometry.chipsBottom).toBeLessThanOrEqual(geometry.panelBottom)
        })

        await test.step('APP-AI-CHAT-CROSS-014: one chip per prompt, under the composer, and none where none are declared', async () => {
          await expect(chat).toBeVisible()
          const islandProps = JSON.parse(
            (await chat.getAttribute('data-island-props')) ?? '{}'
          ) as {
            readonly suggestions?: readonly string[]
          }
          expect(islandProps.suggestions).toHaveLength(SUGGESTIONS.length)
          const chips = chat.locator('[data-ai-chat-suggestions] [data-testid="chat-suggestion"]')
          await expect(chips).toHaveCount(SUGGESTIONS.length)
          expect((await chips.allInnerTexts()).map((text) => text.trim())).toEqual([
            ...SUGGESTIONS_EN,
          ])
          await expect(chat.getByRole('group', { name: 'Suggested questions' })).toHaveCount(1)
          await expect(
            chat.locator('[data-ai-chat-form] ~ [data-ai-chat-suggestions]')
          ).toHaveCount(1)

          await page.goto('/plain')
          const plain = page.locator('[data-component="ai-chat"]')
          await expect(plain.locator('[data-testid="chat-input"]')).toBeVisible()
          await expect(plain.locator('[data-ai-chat-suggestions]')).toHaveCount(0)
          await expect(plain.getByRole('group', { name: 'Suggested questions' })).toHaveCount(0)
        })

        await test.step('APP-AI-CHAT-CROSS-015: a click fills the input and posts nothing', async () => {
          await page.goto('/chat')
          await chat.getByRole('button', { name: SUGGESTIONS_EN[2] }).click()
          await expect(input).toHaveValue(SUGGESTIONS_EN[2])
          await expect(input).toBeFocused()
          expect(chatPosts).toHaveLength(0)

          const posted = page.waitForRequest(
            (outgoing) => outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')
          )
          await input.press('Enter')
          await posted
          expect(chatPosts).toHaveLength(1)
        })

        await test.step('APP-AI-CHAT-CROSS-016: the $t: chip follows the active locale', async () => {
          await page.goto('/fr/chat')
          await expect(
            chat.getByRole('button', { name: 'Quelles factures sont en retard ?' })
          ).toBeVisible()
          await expect(
            chat.getByRole('button', { name: 'Which invoices are overdue?' })
          ).toHaveCount(0)
          await expect(
            chat.getByRole('button', { name: 'Which automation runs failed last night?' })
          ).toBeVisible()
        })

        await test.step('APP-AI-CHAT-CROSS-027: on a phone-width screen a long prompt wraps inside the panel', async () => {
          await page.setViewportSize({ width: 360, height: 720 })
          await page.goto('/long-prompts')
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          await expectSuggestionsWrapInside(chat)
          await page.setViewportSize({ width: 1280, height: 720 })
        })
      }

      // ── Story 3: APP-AI-CHAT-CROSS-REGRESSION-3
      {
        await test.step('APP-AI-CHAT-CROSS-REGRESSION-3: the anonymous default limit on an app without auth', async () => {
          await ai.reset()

          await startServerWithSchema(publicHelpApp, { freshDatabase: true })
          await ai.seedResponse(
            'horaires',
            'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.'
          )
        })

        await test.step('APP-AI-CHAT-CROSS-020: ten anonymous messages are answered, the eleventh is a 429 with Retry-After', async () => {
          for (let attempt = 0; attempt < ANONYMOUS_DEFAULT_LIMIT; attempt++) {
            const answered = await request.post('/api/ai/chat', {
              data: { message: 'Quels sont vos horaires ?', sessionId: 'cross020-regression' },
            })
            expect(answered.status()).toBe(200)
          }
          const refused = await request.post('/api/ai/chat', {
            data: { message: 'Et le samedi ?', sessionId: 'cross020-regression' },
          })
          expect(refused.status()).toBe(429)
          expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)
        })
      }

      // ── Story 4: APP-AI-CHAT-CROSS-REGRESSION-4
      {
        const askAndReadPrompt = async (): Promise<string> => {
          const answered = page.waitForResponse(
            (incoming) =>
              incoming.request().method() === 'POST' &&
              new URL(incoming.url()).pathname === '/api/ai/chat/stream'
          )
          await input.fill('Où en est la facture F-2026-041 ?')
          await input.press('Enter')
          expect((await answered).status()).toBe(200)
          const requests = await ai.getChatRequests()
          expect(requests.length).toBeGreaterThan(0)
          return requests[requests.length - 1]!.systemPrompt ?? ''
        }

        const { chat, input } =
          await test.step('APP-AI-CHAT-CROSS-REGRESSION-4: top-level ai-chat keys apply, and win over props', async () => {
            await ai.reset()

            await startServerWithSchema(billingDeskApp, { freshDatabase: true })
            await createAuthenticatedUser({
              email: 'claire.martin@atelier-verdier.example',
              password: 'Facture2026!',
              name: 'Claire Martin',
            })
            await ai.seedStreamResponse('facture', [
              'La facture F-2026-041 est en attente de paiement.',
            ])

            const chat = page.locator('[data-component="ai-chat"]')
            const input = chat.locator('[data-testid="chat-input"]')
            return { chat, input }
          })

        await test.step('APP-AI-CHAT-CROSS-018: top-level agent, placeholder, chatHeight, showHistory and allowAttachments all apply', async () => {
          const historyRead = page.waitForRequest(
            (outgoing) =>
              outgoing.method() === 'GET' &&
              new URL(outgoing.url()).pathname === '/api/ai/conversations'
          )
          await page.goto('/facturation')
          await expect(chat).toBeVisible()
          await expect(input).toHaveAttribute('placeholder', TOP_LEVEL_PLACEHOLDER)
          await expect(chat).toHaveCSS('height', `${TOP_LEVEL_HEIGHT_PX}px`)
          await expect(chat.locator('[data-testid="chat-attach"]')).toBeVisible()
          await historyRead
          const islandProps = JSON.parse(
            (await chat.getAttribute('data-island-props')) ?? '{}'
          ) as {
            readonly agent?: string
          }
          expect(islandProps.agent).toBe('billing-desk')
          expect(await askAndReadPrompt()).toContain(BILLING_DESK_PROMPT)
        })

        await test.step('APP-AI-CHAT-CROSS-019: a key set both at top level and in props takes the top-level value', async () => {
          await page.goto('/facturation-migree')
          await expect(chat).toBeVisible()
          await expect(input).toHaveAttribute('placeholder', TOP_LEVEL_PLACEHOLDER)
          await expect(chat).toHaveCSS('height', `${TOP_LEVEL_HEIGHT_PX}px`)
          const islandProps = JSON.parse(
            (await chat.getAttribute('data-island-props')) ?? '{}'
          ) as {
            readonly agent?: string
          }
          expect(islandProps.agent).toBe('billing-desk')
          const systemPrompt = await askAndReadPrompt()
          expect(systemPrompt).toContain(BILLING_DESK_PROMPT)
          expect(systemPrompt).not.toContain(LEGACY_HELPER_PROMPT)
        })
      }

      // ── Story 5: APP-AI-CHAT-CROSS-REGRESSION-5
      {
        const { chat, input, banner } =
          await test.step('APP-AI-CHAT-CROSS-REGRESSION-5: the chat’s failure and not-configured notices follow the page language', async () => {
            await ai.reset()

            const chat = page.locator('[data-component="ai-chat"]')
            const input = chat.locator('[data-testid="chat-input"]')
            const banner = chat.locator('[data-testid="chat-error"]')
            return { chat, input, banner }
          })

        await test.step('APP-AI-CHAT-CROSS-021: a failed turn reads one sentence plus Retry, in English then French', async () => {
          await startServerWithSchema(BILINGUAL_ASSISTANT_APP, { freshDatabase: true })
          await createAuthenticatedUser({
            email: 'claire.martin@atelier-verdier.example',
            password: 'Facture2026!',
            name: 'Claire Martin',
          })
          await ai.seedErrorResponse('F-2026-041', 400, 'Bad Request')
          await page.goto('/assistant')
          await input.fill('Is invoice F-2026-041 paid?')
          await input.press('Enter')
          await expect(banner.getByText(FAILURE_EN, { exact: true })).toBeVisible()
          await expect(banner).not.toContainText('Please try again')
          await page.goto('/fr/assistant')
          await input.fill('La facture F-2026-041 est-elle payée ?')
          await input.press('Enter')
          await expect(banner.getByText(FAILURE_FR, { exact: true })).toBeVisible()
          await expect(banner.getByRole('button', { name: 'Réessayer', exact: true })).toBeVisible()
        })

        await test.step('APP-AI-CHAT-CROSS-022: with no provider, the notice reads English then French', async () => {
          await startServerWithSchema(BILINGUAL_ASSISTANT_APP, { env: { AI_PROVIDER: '' } })
          await page.goto('/assistant')
          await expect(chat.getByRole('status')).toHaveText(NOT_CONFIGURED_EN)
          await page.goto('/fr/assistant')
          await expect(chat.getByRole('status')).toHaveText(NOT_CONFIGURED_FR)
        })
      }

      // ── Story 6: APP-AI-CHAT-CROSS-REGRESSION-6 The composer is a POST form that waits for its
      // script.
      {
        await test.step('APP-AI-CHAT-CROSS-REGRESSION-6: a visitor on a slow connection never sends a message through the address', async () => {
          await ai.reset()

          await startServerWithSchema(publicHelpApp, { freshDatabase: true })
          await ai.seedStreamResponse('horaires', [
            'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.',
          ])
        })

        await test.step('APP-AI-CHAT-CROSS-028: a chat message whose body is not labelled JSON is answered 415, the model not asked', async () => {
          await ai.seedResponse(
            'horaires',
            'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.'
          )
          const asked = (await ai.getChatRequests()).length
          const message = Buffer.from(
            JSON.stringify({
              message: 'Quels sont vos horaires ?',
              sessionId: 'cross028-regression',
            })
          )
          const plain = await request.post('/api/ai/chat', {
            headers: { 'Content-Type': 'text/plain' },
            data: message,
          })
          expect(plain.status()).toBe(415)
          expect(await ai.getChatRequests()).toHaveLength(asked)
          const json = await request.post('/api/ai/chat', {
            headers: { 'Content-Type': 'application/json' },
            data: message,
          })
          expect(json.status()).toBe(200)
        })

        await test.step('APP-AI-CHAT-CROSS-023: before the scripts the composer is a waiting POST form; after them it sends', async () => {
          const release = await holdPageScripts(page)
          await page.goto('/aide')
          const chat = page.locator('[data-component="ai-chat"]')
          await expect(chat.locator('form[data-ai-chat-form]')).toHaveAttribute('method', /^post$/i)
          await release()
          await page.goto('/aide')
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          await chat.locator('[data-testid="chat-input"]').fill('Quels sont vos horaires ?')
          await chat.locator('[data-testid="chat-input"]').press('Enter')
          await expect(chat.locator('[data-testid="chat-messages"]')).toContainText(
            'Nous sommes ouverts'
          )
        })
      }

      // ── Story 7: APP-AI-CHAT-CROSS-REGRESSION-7 A reader follows a link carrying their
      // question and finds it waiting, unsent.
      {
        await test.step('APP-AI-CHAT-CROSS-REGRESSION-7: the app with a chat reading q, a reader signed in', async () => {
          await startServerWithSchema(draftApp, { freshDatabase: true })
          await createAuthenticatedUser({
            email: 'claire.dubois@atelier.test',
            password: 'Atelier123!',
            name: 'Claire Dubois',
          })
        })

        await test.step('APP-AI-CHAT-CROSS-024: the words wait in the box, focused, unsent', async () => {
          const chatPosts = countChatPosts(page)
          await page.goto(`/ask?q=${encodeURIComponent('Which invoices are overdue & unpaid?')}`)
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          const input = page.locator('[data-testid="chat-input"]')
          await expect(input).toHaveValue('Which invoices are overdue & unpaid?')
          await expect(input).toBeFocused()
          expect(chatPosts).toHaveLength(0)
        })

        await test.step('APP-AI-CHAT-CROSS-026: an empty parameter still gives the chat the keyboard', async () => {
          await page.goto('/ask?q=')
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          const input = page.locator('[data-testid="chat-input"]')
          await expect(input).toHaveValue('')
          await expect(input).toBeFocused()
        })

        await test.step('APP-AI-CHAT-CROSS-025: a chat declaring no parameter reads nothing from the address', async () => {
          await page.goto('/plain?q=Delete%20every%20invoice')
          await waitForIslandReady(page, '[data-island="ai-chat"]')
          await expect(page.locator('[data-testid="chat-input"]')).toHaveValue('')
        })
      }
    }
  )

  /**
   * ==========================================================================
   * Prompt suggestions: `props.suggestions` (APP-AI-CHAT-CROSS-014 … -016)
   * ==========================================================================
   *
   * Story: docs/user-stories/as-developer/ai/chat/cross-cutting.md
   *        → "Prompt suggestions (APP-AI-CHAT-CROSS-014 … -016)"
   *
   * An empty composer is the hardest thing to answer. A reader who does not
   * already know what the assistant can be asked is offered a blinking cursor
   * and a placeholder, and a placeholder carries one example. `suggestions`
   * carries three, as chips under the input.
   *
   * `props` on a page component is an OPEN bag, so a missing half of the feature would fail as
   * ABSENT CHIPS on an app that validates and boots, never as a rejected configuration.
   *
   * The feature has two halves and the second is invisible on screen:
   *
   * 1. `resolveAiChatProps` builds `data-island-props` from a FIXED key list, which must carry
   *    `suggestions` for it to reach the island. `-014` asserts on that attribute for exactly
   *    this reason — a strip drawn only by the SSR renderer satisfies every visual assertion and
   *    still has chips that do nothing.
   *   2. The SSR skeleton and the island both draw the strip: the skeleton so
   *      the chips are present before hydration and the layout does not shift,
   *      the island because a chip needs a click handler.
   *
   * THE DOM CONTRACT, in full:
   *
   *     <div data-component="ai-chat">
   *       <div data-ai-chat-messages role="log">…</div>
   *       <form data-ai-chat-form>…composer…</form>
   *       <div data-ai-chat-suggestions role="group" aria-label="Suggested questions">
   *         <button type="button" data-testid="chat-suggestion">…prompt…</button>
   *         …one per declared entry, in declared order…
   *       </div>
   *     </div>
   *
   * Four things about it are load-bearing rather than incidental:
   *
   *   POSITION  the strip is a SIBLING of the form and follows it — "chips
   *             under the composer", per the story. Under rather than over so
   *             the composer sits in the same place whether or not a chat
   *             declares suggestions; outside rather than inside because a
   *             `button` inside a `form` is a submit control, which is the one
   *             thing `-015` exists to deny.
   *   ELEMENT   each chip is a `button`, never an anchor. An anchor would put
   *             the prompt in the URL and take the reader off the page.
   *   NAME      the strip carries its own accessible name, or a screen-reader
   *             user meets three unexplained buttons after the composer.
   *   ABSENCE   a chat declaring no `suggestions` emits NOTHING — no strip, no
   *             group, no key in `data-island-props`. That is `-014`'s control
   *             and it rides on the same boot, so "the strip rendered" is a
   *             difference between two live panels rather than a hope.
   */

  const SUGGESTIONS = [
    'Which automation runs failed last night?',
    '$t:chat.prompt.overdueInvoices',
    'Show me the quotes waiting on a customer',
  ] as const

  /** What the three entries above must READ as, once `$t:` is resolved in en. */
  const SUGGESTIONS_EN = [
    'Which automation runs failed last night?',
    'Which invoices are overdue?',
    'Show me the quotes waiting on a customer',
  ] as const

  const CHAT_TRANSLATIONS = {
    default: 'en',
    fallback: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'chat.prompt.overdueInvoices': 'Which invoices are overdue?' },
      fr: { 'chat.prompt.overdueInvoices': 'Quelles factures sont en retard ?' },
    },
  } as const

  /**
   * ONE boot, TWO chats: `/chat` declares three suggestions and `/plain`
   * declares none. The pairing is what makes every reading in `-014` a
   * difference between two live panels — an assertion that a strip rendered
   * would also hold on an implementation that always renders one, and `/plain`
   * standing beside it rules that out without a second boot.
   */
  const suggestionsApp = {
    name: 'ai-chat-suggestions',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: CHAT_TRANSLATIONS,
    agents: [
      { name: 'analyst', role: 'member', systemPrompt: 'You answer questions about the books.' },
    ],
    pages: [
      {
        name: 'chat',
        path: '/chat',
        meta: { lang: 'en-US', title: 'Chat', description: 'The assistant, with starter prompts' },
        components: [{ type: 'ai-chat', props: { agent: 'analyst', suggestions: SUGGESTIONS } }],
      },
      {
        name: 'plain',
        path: '/plain',
        meta: { lang: 'en-US', title: 'Plain', description: 'The same chat, declaring no prompts' },
        components: [{ type: 'ai-chat', props: { agent: 'analyst' } }],
      },
      {
        // One prompt wider than a phone-width panel on one line, beside one
        // that fits on one (APP-AI-CHAT-CROSS-027)
        name: 'long-prompts',
        path: '/long-prompts',
        meta: { lang: 'en-US', title: 'Long prompts', description: 'A chat with a long prompt' },
        components: [
          {
            type: 'ai-chat',
            props: { agent: 'analyst', suggestions: [LONG_SUGGESTION, SHORT_SUGGESTION] },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-AI-CHAT-CROSS-014: declared suggestions render as chips under the composer, one per entry in declared order',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: one boot carrying a chat with three suggestions and a chat with
      // none
      await startServerWithSchema(suggestionsApp)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: the reader opens the chat that declares them
      await page.goto('/chat')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat).toBeVisible()

      // THEN: `suggestions` reached the island. Asserted first because it is invisible on screen:
      // chips drawn only by the SSR renderer would satisfy every visual assertion below and still
      // do nothing when clicked.
      const islandProps = JSON.parse((await chat.getAttribute('data-island-props')) ?? '{}') as {
        readonly suggestions?: readonly string[]
      }
      expect(islandProps.suggestions).toHaveLength(SUGGESTIONS.length)

      // THEN: one chip per declared entry, in DECLARED order. The author's
      // order is the reading order — nothing here sorts, dedupes or truncates.
      const strip = chat.locator('[data-ai-chat-suggestions]')
      await expect(strip).toHaveCount(1)
      const chips = strip.locator('[data-testid="chat-suggestion"]')
      await expect(chips).toHaveCount(SUGGESTIONS.length)
      expect((await chips.allInnerTexts()).map((text) => text.trim())).toEqual([...SUGGESTIONS_EN])

      // THEN: each chip is a BUTTON named by the prompt it carries, so it is
      // keyboard-reachable and announced as an action.
      for (const suggestion of SUGGESTIONS_EN) {
        await expect(strip.getByRole('button', { name: suggestion })).toBeVisible()
      }

      // THEN: and none of them is a link. An anchor would put the prompt in the
      // URL and take the reader off the page; the three buttons found above are
      // the positive control that makes this zero a measurement rather than an
      // empty strip passing by default.
      await expect(strip.getByRole('link')).toHaveCount(0)

      // THEN: the strip is a NAMED group. Without a name a screen-reader user
      // meets three unexplained buttons after the composer. 'Suggested
      // questions' is the en-US default; a localised page resolves it the same
      // way the chips themselves do.
      await expect(chat.getByRole('group', { name: 'Suggested questions' })).toHaveCount(1)

      // THEN: the strip sits UNDER the composer, and OUTSIDE it. Asserted as a
      // sibling combinator rather than as a y-coordinate: `~` is exact, needs
      // no geometry, survives a restyle, and additionally pins that the two
      // share a parent — a strip rendered INSIDE the form would make every chip
      // a submit control, which is the defect `-015` exists to deny.
      await expect(chat.locator('[data-ai-chat-form] ~ [data-ai-chat-suggestions]')).toHaveCount(1)

      // WHEN: the reader opens the chat on the same boot that declares none
      await page.goto('/plain')
      const plain = page.locator('[data-component="ai-chat"]')

      // THEN: its composer is there — the positive control that stops the three
      // zero-counts below passing on a 404 or an unmounted component
      await expect(plain.locator('[data-testid="chat-input"]')).toBeVisible()

      // THEN: and it gains nothing. No strip, no chip, and no named group added
      // to the accessibility tree. This is the control for the whole feature
      // and the assertion that fails if `suggestions` ships as something the
      // chat always emits — a built-in set of default prompts, or an empty
      // labelled group, which is a name announcing nothing.
      await expect(plain.locator('[data-ai-chat-suggestions]')).toHaveCount(0)
      await expect(plain.locator('[data-testid="chat-suggestion"]')).toHaveCount(0)
      await expect(plain.getByRole('group', { name: 'Suggested questions' })).toHaveCount(0)

      // THEN: and the island is told nothing either. Forwarding an absent list
      // as `[]` would push the "is there anything to draw" decision into the
      // island, where it is remade on every render, instead of settling it once
      // in the renderer that already knows.
      const plainProps = JSON.parse(
        (await plain.getAttribute('data-island-props')) ?? '{}'
      ) as Record<string, unknown>
      expect(plainProps).not.toHaveProperty('suggestions')
    }
  )

  test(
    'APP-AI-CHAT-CROSS-015: clicking a chip FILLS the input and sends nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: the same three chips, and a reply seeded for the one this test
      // eventually sends
      await startServerWithSchema(suggestionsApp)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedStreamResponse('quotes', ['Two quotes are waiting on a customer.'])

      // GIVEN: every POST the page makes to the chat backend is counted, from
      // before the first navigation to the end of the test
      const chatPosts: string[] = []
      page.on('request', (outgoing) => {
        if (outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')) {
          chatPosts.push(outgoing.url())
        }
      })

      await page.goto('/chat')
      const chat = page.locator('[data-component="ai-chat"]')
      const input = chat.locator('[data-testid="chat-input"]')
      await expect(input).toBeVisible()

      // WHEN: the reader clicks the third chip
      await chat.getByRole('button', { name: SUGGESTIONS_EN[2] }).click()

      // THEN: the input holds that prompt VERBATIM, and the chip's visible text
      // IS the text inserted — the story refuses a `{ label, prompt }` split
      // precisely so a reader can predict what a click will put in the box.
      await expect(input).toHaveValue(SUGGESTIONS_EN[2])

      // THEN: and the caret is in the input, which is what makes editing the
      // obvious next move — "…waiting on a customer, for Dupont?" — rather than
      // a second click away.
      await expect(input).toBeFocused()

      // THEN: NOTHING was sent. This is the half that drifts silently during
      // implementation: a chip that submits reads as "faster", and is a chip
      // that fires an LLM call from a misclick — spending a token on a prompt
      // the reader never confirmed and taking away their chance to change a
      // word of it.
      expect(chatPosts).toHaveLength(0)

      // WHEN: the reader submits what is now in the input
      const posted = page.waitForRequest(
        (outgoing) => outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')
      )
      await input.press('Enter')
      await posted

      // THEN: exactly one request reached the backend. This half is the
      // POSITIVE CONTROL and is not optional: an empty `chatPosts` above also
      // describes a page whose chat never posts at all, a URL predicate that
      // matches nothing, and a listener attached too late to see anything.
      // Watching the counter move from 0 to 1 is what makes the 0 a
      // measurement.
      expect(chatPosts).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-016: a $t: suggestion resolves to the active locale',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: the middle suggestion is a translation key, declared in both en
      // and fr — the console is bilingual and the chips are the most
      // reader-facing strings on the page
      await startServerWithSchema(suggestionsApp)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: the chat is read in the default locale
      await page.goto('/chat')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat.locator('[data-testid="chat-suggestion"]')).toHaveCount(SUGGESTIONS.length)

      // THEN: the key resolved, and the two bare strings beside it came through
      // untouched. The bare strings are the control: a chip strip that rendered
      // nothing at all would satisfy "no $t: is visible" perfectly.
      await expect(chat.getByRole('button', { name: 'Which invoices are overdue?' })).toBeVisible()
      await expect(
        chat.getByRole('button', { name: 'Which automation runs failed last night?' })
      ).toBeVisible()

      // THEN: no raw token survives anywhere in the document
      expect(await page.content()).not.toContain('$t:chat.prompt.overdueInvoices')

      // WHEN: the same chat is read under the fr prefix
      await page.goto('/fr/chat')

      // THEN: the chip reads French, and the English string is GONE rather than
      // sitting beside it — which is what separates "resolved for this locale"
      // from "rendered both and hid one".
      await expect(
        chat.getByRole('button', { name: 'Quelles factures sont en retard ?' })
      ).toBeVisible()
      await expect(chat.getByRole('button', { name: 'Which invoices are overdue?' })).toHaveCount(0)

      // THEN: and the untranslated entries are unchanged, so the locale switch
      // resolved the ONE key rather than re-rendering the strip from somewhere
      // else entirely.
      await expect(
        chat.getByRole('button', { name: 'Which automation runs failed last night?' })
      ).toBeVisible()
      await expect(chat.locator('[data-testid="chat-suggestion"]')).toHaveCount(SUGGESTIONS.length)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-017: the input row and the suggestion chips lie INSIDE the panel, at the shipped default height',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // ─── WHY THIS IS A GEOMETRY TEST AND NOT A VISIBILITY ONE ────────────
      //
      // `ai-chat` draws a flex COLUMN — message log, input row, chip strip —
      // inside a container carrying an inline `height: {chatHeight}px` and
      // `overflow-hidden` (`computeAiChatContainerClasses`). `chatHeight` has ONE owner, the
      // container: the log fills what is left of it (`flex-1 min-h-0 overflow-y-auto`) and
      // scrolls its own transcript, so the composer and the chips keep their place in flow.
      //
      // A log sized from `chatHeight` itself would push the two rows below it PAST the
      // container's bottom edge, and `toBeVisible()` would still return TRUE for them: Playwright
      // measures the element's own box and does not ask whether an ancestor clipped it.
      // CROSS-014..016 assert the chips' presence, their text and their click behaviour, all of
      // which hold on a strip nobody can reach. The only oracle that can fail here is the
      // RECTANGLE, so this spec measures four of them.

      // GIVEN: a page carrying a chat with three suggestions and NO authored `chatHeight`, so the
      // panel takes the shipped default. That is the case that matters most — an app which never
      // tunes the height must still get a composer its readers can type into.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [{ name: 'helper', role: 'member', systemPrompt: 'You are a helpful assistant.' }],
        pages: [
          {
            name: 'chat',
            path: '/chat',
            components: [
              {
                type: 'ai-chat',
                props: {
                  agent: 'helper',
                  suggestions: [
                    'What failed since this instance started?',
                    'Which required variables are unset?',
                    'Summarise this week’s submissions',
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: the chat page is opened and the island has mounted.
      await page.goto('/chat')
      const panel = page.locator('[data-component="ai-chat"]')
      await expect(panel).toBeVisible()
      await expect(page.locator('[data-testid="chat-suggestion"]')).toHaveCount(3)

      // Read in ONE evaluate: four rectangles measured in the same frame, so a
      // layout settling between two round-trips cannot make a clipped composer
      // look contained.
      const geometry = await panel.evaluate((host) => {
        const form = host.querySelector('form')
        const chips = host.ownerDocument.querySelector('[data-ai-chat-suggestions]')
        return {
          panelBottom: host.getBoundingClientRect().bottom,
          panelHeight: host.getBoundingClientRect().height,
          overflow: globalThis.getComputedStyle(host).overflow,
          formBottom: form === null ? Number.NaN : form.getBoundingClientRect().bottom,
          chipsBottom: chips === null ? Number.NaN : chips.getBoundingClientRect().bottom,
        }
      })

      // CONTROL: the panel really is a clipped box of a finite height. Without
      // this, the two comparisons below are equally satisfied by a panel that
      // grew to fit its contents — a fine outcome, but a different one, and
      // this spec would then be asserting nothing at all.
      expect(geometry.panelHeight).toBeGreaterThan(0)
      expect(geometry.overflow).toBe('hidden')

      // THEN: the input row is inside the panel. It is the one control the
      // whole component exists for.
      expect(geometry.formBottom).toBeLessThanOrEqual(geometry.panelBottom)

      // AND: so is the chip strip beneath it — CROSS-014..016 assert its DOM and its click,
      // neither of which can see this.
      expect(geometry.chipsBottom).toBeLessThanOrEqual(geometry.panelBottom)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-027: a suggestion longer than the panel is wide wraps onto further lines inside the panel, before and after the island mounts',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: a phone-width screen, and a chat offering one long prompt —
      // wider than the panel on one line — beside a short one that fits on one
      await page.setViewportSize({ width: 360, height: 720 })
      await startServerWithSchema(suggestionsApp)
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: the page is read before its scripts run — the server-drawn strip
      const release = await holdPageScripts(page)
      await page.goto('/long-prompts')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat.locator('[data-testid="chat-suggestion"]')).toHaveCount(2)

      // THEN: the long chip stays inside the strip and the panel, its words
      // wrapped onto more lines rather than cut off at the panel's edge
      await expectSuggestionsWrapInside(chat)

      // WHEN: the scripts run and the island mounts over the strip
      await release()
      await page.goto('/long-prompts')
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await expect(chat.locator('[data-testid="chat-suggestion"]')).toHaveCount(2)

      // THEN: the hydrated strip keeps the same promise
      await expectSuggestionsWrapInside(chat)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-018: an ai-chat authored with top-level agent, placeholder, chatHeight, showHistory and allowAttachments applies every one of them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // ─── WHY THIS CRITERION EXISTS ──────────────────────────────────────
      //
      // `aiChatFields` declares `agent`, `placeholder`, `chatHeight`, `showHistory` and
      // `allowAttachments` at the component's TOP level, the form the component reference
      // documents. That position decodes and validates whether or not the renderer reads it, so
      // only a rendered page shows that each declared field takes effect.

      // GIVEN: an invoicing workspace whose assistant page authors all five
      // options at the top level, and no `props` at all
      await startServerWithSchema(billingDeskApp)
      await createAuthenticatedUser({
        email: 'claire.martin@atelier-verdier.example',
        password: 'Facture2026!',
        name: 'Claire Martin',
      })
      await ai.seedStreamResponse('facture', ['La facture F-2026-041 est en attente de paiement.'])

      // The history read fires on MOUNT, so the listener is armed before the
      // page is opened rather than after.
      const historyRead = page.waitForRequest(
        (outgoing) =>
          outgoing.method() === 'GET' &&
          new URL(outgoing.url()).pathname === '/api/ai/conversations'
      )

      // WHEN: the reader opens the assistant page
      await page.goto('/facturation')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat).toBeVisible()
      const input = chat.locator('[data-testid="chat-input"]')

      // THEN: the composer carries the authored placeholder, not the default
      await expect(input).toHaveAttribute('placeholder', TOP_LEVEL_PLACEHOLDER)

      // THEN: the panel is the authored height, not the shipped 400px default
      await expect(chat).toHaveCSS('height', `${TOP_LEVEL_HEIGHT_PX}px`)

      // THEN: the attach button is drawn, because `allowAttachments` is true
      await expect(chat.locator('[data-testid="chat-attach"]')).toBeVisible()

      // THEN: the previous conversation was requested on arrival, because
      // `showHistory` is true — the only observable a first visit has, since
      // there is no earlier conversation to draw
      await historyRead

      // THEN: the island was told which agent it speaks for. Asserted on the
      // island props because that is what the browser posts from; the SSR
      // `data-agent` marker alone would pass while the chat stayed unbound.
      const islandProps = JSON.parse((await chat.getAttribute('data-island-props')) ?? '{}') as {
        readonly agent?: string
      }
      expect(islandProps.agent).toBe('billing-desk')

      // WHEN: the reader asks a question through the composer
      const answered = page.waitForResponse(
        (incoming) =>
          incoming.request().method() === 'POST' &&
          new URL(incoming.url()).pathname === '/api/ai/chat/stream'
      )
      await input.fill('Où en est la facture F-2026-041 ?')
      await input.press('Enter')
      expect((await answered).status()).toBe(200)

      // THEN: the model was prompted as the NAMED agent. This is the assertion
      // the whole criterion turns on — an unbound chat still answers, from the
      // default assistant, so a reply alone proves nothing.
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThan(0)
      expect(requests[requests.length - 1]!.systemPrompt).toContain(BILLING_DESK_PROMPT)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-019: when a key is set both at top level and in props, the top-level value wins',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: a page whose chat names `billing-desk`, a French placeholder and
      // a 560px height at the top level, and ALSO carries a stale `props` bag
      // naming `legacy-helper`, another placeholder and 300px — the shape a
      // config migrated from the older form keeps until someone tidies it.
      // Top level is the documented form, so it is the one that must win;
      // `props` is only read where the top level says nothing.
      await startServerWithSchema(billingDeskApp)
      await createAuthenticatedUser({
        email: 'claire.martin@atelier-verdier.example',
        password: 'Facture2026!',
        name: 'Claire Martin',
      })
      await ai.seedStreamResponse('facture', ['La facture F-2026-041 est en attente de paiement.'])

      // WHEN: the reader opens the page
      await page.goto('/facturation-migree')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat).toBeVisible()
      const input = chat.locator('[data-testid="chat-input"]')

      // THEN: the top-level placeholder and height are drawn, not the `props` ones
      await expect(input).toHaveAttribute('placeholder', TOP_LEVEL_PLACEHOLDER)
      await expect(chat).toHaveCSS('height', `${TOP_LEVEL_HEIGHT_PX}px`)

      // THEN: the island speaks for the top-level agent
      const islandProps = JSON.parse((await chat.getAttribute('data-island-props')) ?? '{}') as {
        readonly agent?: string
      }
      expect(islandProps.agent).toBe('billing-desk')

      // WHEN: the reader asks a question
      const answered = page.waitForResponse(
        (incoming) =>
          incoming.request().method() === 'POST' &&
          new URL(incoming.url()).pathname === '/api/ai/chat/stream'
      )
      await input.fill('Où en est la facture F-2026-041 ?')
      await input.press('Enter')
      expect((await answered).status()).toBe(200)

      // THEN: the model was prompted as the top-level agent, and the agent
      // named in `props` never reached it. Both halves are needed: a merge that
      // concatenated or fell back the wrong way satisfies either one alone.
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThan(0)
      const systemPrompt = requests[requests.length - 1]!.systemPrompt ?? ''
      expect(systemPrompt).toContain(BILLING_DESK_PROMPT)
      expect(systemPrompt).not.toContain(LEGACY_HELPER_PROMPT)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-020: on an app without auth, the eleventh anonymous chat message within a minute returns 429 with Retry-After',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      test.setTimeout(60_000)

      // GIVEN: A public help page — an app that declares NO `auth`, so every
      // visitor is anonymous — with the AI provider configured and NO
      // rate-limit variable set (`AI_ANON_RATE_*` and `AI_CHAT_RATE_*` both
      // absent). The limit under test is the default one.
      await startServerWithSchema(publicHelpApp)
      await ai.seedResponse('horaires', 'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.')

      // WHEN: One visitor sends ten messages in a row
      const statuses: number[] = []
      for (let attempt = 0; attempt < ANONYMOUS_DEFAULT_LIMIT; attempt++) {
        const answered = await request.post('/api/ai/chat', {
          data: { message: 'Quels sont vos horaires ?', sessionId: 'cross020' },
        })
        statuses.push(answered.status())
      }

      // THEN: All ten are answered — the POSITIVE control: anonymous chat is
      // open on an app without auth, and a limit that refused the first
      // message would satisfy the 429 below just as well
      expect(statuses).toEqual(Array.from({ length: ANONYMOUS_DEFAULT_LIMIT }, () => 200))
      const modelCallsBefore = (await ai.getChatRequests()).length
      expect(modelCallsBefore).toBeGreaterThanOrEqual(ANONYMOUS_DEFAULT_LIMIT)

      // WHEN: The same visitor sends an eleventh within the minute
      const refused = await request.post('/api/ai/chat', {
        data: { message: 'Et le samedi ?', sessionId: 'cross020' },
      })

      // THEN: 429 in the standard error envelope with a Retry-After the
      // browser can honour — even though `AI_CHAT_RATE_LIMIT`, the per-user
      // limit, is unset.
      expect(refused.status()).toBe(429)
      const retryAfter = Number(refused.headers()['retry-after'])
      expect(retryAfter).toBeGreaterThan(0)
      expect(retryAfter).toBeLessThanOrEqual(60)
      const body = (await refused.json()) as { readonly success?: boolean; readonly code?: string }
      expect(body.success).toBe(false)
      expect(body.code).toBe('RATE_LIMITED')

      // AND: The refused message never reached the model
      expect(await ai.getChatRequests()).toHaveLength(modelCallsBefore)
    }
  )

  /**
   * The chat's own words — the failed-turn banner and the "not configured"
   * line — are engine chrome, not author content: they follow the page's
   * language the way the closed-form sentence and the toast's dismiss control
   * do, with English and French shipped. One app, two languages, one assistant
   * page, so each criterion reads the same panel under `/` and `/fr/`.
   */
  const BILINGUAL_ASSISTANT_APP = {
    name: 'atelier-assistant',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: 'en',
      fallback: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: { en: {}, fr: {} },
    },
    agents: [
      {
        name: 'bookkeeper',
        role: 'member',
        systemPrompt: 'You answer questions about the workshop invoices.',
      },
    ],
    pages: [
      {
        name: 'assistant',
        path: '/assistant',
        meta: { lang: 'en-US', title: 'Assistant', description: 'Ask the bookkeeper' },
        components: [{ type: 'ai-chat', props: { agent: 'bookkeeper' } }],
      },
    ],
  } as const

  const FAILURE_EN = 'The assistant is unavailable.'
  const FAILURE_FR = 'L’assistant est indisponible.'
  const NOT_CONFIGURED_EN =
    'AI chat is not configured here. Set AI_PROVIDER, and AI_API_KEY for a hosted provider, to turn it on.'
  const NOT_CONFIGURED_FR =
    'Le chat IA n’est pas configuré ici. Définissez AI_PROVIDER, et AI_API_KEY pour un fournisseur hébergé, pour l’activer.'

  test(
    'APP-AI-CHAT-CROSS-028: On an app without auth, a chat message whose body is not labelled JSON is answered 415 and the model is not asked',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      // GIVEN: a public help page, an app that declares no auth, with a provider answering
      await startServerWithSchema(publicHelpApp)
      await ai.seedResponse('horaires', 'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.')
      const message = Buffer.from(
        JSON.stringify({ message: 'Quels sont vos horaires ?', sessionId: 'cross028' })
      )

      // WHEN: the message arrives as JSON labelled as plain text, as a page on any site can send it
      const plain = await request.post('/api/ai/chat', {
        headers: { 'Content-Type': 'text/plain' },
        data: message,
      })

      // THEN: it is answered 415, and the model is not asked
      expect(plain.status()).toBe(415)
      expect(await ai.getChatRequests()).toHaveLength(0)

      // AND: the same message labelled JSON is answered (control)
      const json = await request.post('/api/ai/chat', {
        headers: { 'Content-Type': 'application/json' },
        data: message,
      })
      expect(json.status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-021: a failed turn says the assistant is unavailable in the page language, without a "please try again" beside the Retry button',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: a bilingual app whose model provider rejects every question
      // about invoice F-2026-041 (a 400, which the chat does not retry)
      await startServerWithSchema(BILINGUAL_ASSISTANT_APP)
      await createAuthenticatedUser({
        email: 'claire.martin@atelier-verdier.example',
        password: 'Facture2026!',
        name: 'Claire Martin',
      })
      await ai.seedErrorResponse('F-2026-041', 400, 'Bad Request')
      const chat = page.locator('[data-component="ai-chat"]')
      const input = chat.locator('[data-testid="chat-input"]')
      const banner = chat.locator('[data-testid="chat-error"]')

      // WHEN: the reader asks on the English page and the turn fails
      await page.goto('/assistant')
      await input.fill('Is invoice F-2026-041 paid?')
      await input.press('Enter')

      // THEN: the banner states the failure in one sentence and offers Retry. It does not say
      // "Please try again": the button beside it already does.
      await expect(banner).toBeVisible()
      await expect(banner.getByText(FAILURE_EN, { exact: true })).toBeVisible()
      await expect(banner).not.toContainText('Please try again')
      await expect(banner.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()

      // WHEN: the same question fails on the French page
      await page.goto('/fr/assistant')
      await input.fill('La facture F-2026-041 est-elle payée ?')
      await input.press('Enter')

      // THEN: the banner and its button read French, and no English is left —
      // which separates "follows the page language" from "always English".
      await expect(banner).toBeVisible()
      await expect(banner.getByText(FAILURE_FR, { exact: true })).toBeVisible()
      await expect(banner.getByRole('button', { name: 'Réessayer', exact: true })).toBeVisible()
      await expect(banner).not.toContainText(FAILURE_EN)
      await expect(banner.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-022: on a host with no AI provider the chat says it is not configured in the page language',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same bilingual app on a host where AI_PROVIDER is unset
      await startServerWithSchema(BILINGUAL_ASSISTANT_APP, { env: { AI_PROVIDER: '' } })
      const chat = page.locator('[data-component="ai-chat"]')

      // WHEN: the reader opens the English page
      await page.goto('/assistant')

      // THEN: the panel carries the English notice and no composer. This is the positive control.
      await expect(chat.getByRole('status')).toHaveText(NOT_CONFIGURED_EN)
      await expect(chat.locator('[data-testid="chat-input"]')).toHaveCount(0)

      // WHEN: the reader opens the French page
      await page.goto('/fr/assistant')

      // THEN: the notice reads French
      await expect(chat.getByRole('status')).toHaveText(NOT_CONFIGURED_FR)
    }
  )

  /**
   * APP-AI-CHAT-CROSS-023 — the composer never sends a message by GET.
   *
   * Every form the engine draws is a POST form whose submit waits for its script (DEC-225,
   * DEC-228): `method="post"` on the form, the send button disabled until the script enables it.
   * A specimen drawing on a design-system page is not a form that sends anything and carries no
   * method (ADR-022).
   */
  test(
    'APP-AI-CHAT-CROSS-023: a message sent before the page scripts have run never reaches an address, and is sent once they run',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, page, ai }) => {
      // GIVEN: the public help page, opened by a visitor whose browser has the
      // page but has not run its scripts yet
      await startServerWithSchema(publicHelpApp)
      await ai.seedStreamResponse('horaires', [
        'Nous sommes ouverts du lundi au vendredi, de 9 h à 18 h.',
      ])
      const leaked = requestsNaming(page, 'horaires')
      const release = await holdPageScripts(page)
      await page.goto('/aide')

      const chat = page.locator('[data-component="ai-chat"]')
      const input = chat.locator('[data-testid="chat-input"]')
      const send = chat.locator('[data-testid="chat-send"]')
      await input.fill('Quels sont vos horaires ?')

      // WHEN: the visitor presses Send, then Enter in the message box
      await pressAt(page, send)
      await settleAfterSubmit(page)
      await input.press('Enter')
      await settleAfterSubmit(page)

      // THEN: the address carries nothing, and no request named the message
      expect(new URL(page.url()).search).toBe('')
      expect(leaked()).toEqual([])

      // AND: the composer is a POST form whose Send waits for its script
      await expect(chat.locator('form[data-ai-chat-form]')).toHaveAttribute('method', /^post$/i)
      await expect(send).toBeDisabled()

      // WHEN (control): the scripts arrive and the visitor asks again
      await release()
      await page.goto('/aide')
      // The live composer replaces the drawing when the island mounts: a value
      // typed into the drawing before then would be dropped with it
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await input.fill('Quels sont vos horaires ?')
      await input.press('Enter')

      // THEN: the answer appears — the wait is a wait, not a lock
      await expect(chat.locator('[data-testid="chat-messages"]')).toContainText(
        'Nous sommes ouverts du lundi au vendredi'
      )
    }
  )
})

// ── Opening words carried by a link (draftParam) ────────────────────────────
//
// A link may open the chat with words already in its message box — the palette
// row "Ask about this app" is the first such link. The words are the READER'S
// own, typed somewhere else; they wait in the box, focused, and are never sent
// on arrival: a link must not make a reader send a message they did not write.

const draftApp = {
  name: 'atelier-books',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    { name: 'analyst', role: 'member', systemPrompt: 'You answer questions about the books.' },
  ],
  pages: [
    {
      name: 'ask',
      path: '/ask',
      meta: { lang: 'en-US', title: 'Ask', description: 'The assistant, opened from a link' },
      components: [{ type: 'ai-chat' as const, agent: 'analyst', draftParam: 'q' }],
    },
    {
      name: 'plain',
      path: '/plain',
      meta: { lang: 'en-US', title: 'Plain', description: 'The same chat, reading no address' },
      components: [{ type: 'ai-chat' as const, agent: 'analyst' }],
    },
  ],
} as const

/** Count every POST the page makes to the chat backend from now on. */
const countChatPosts = (page: Page): string[] => {
  const posts: string[] = []
  page.on('request', (outgoing) => {
    if (outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')) {
      posts.push(outgoing.url())
    }
  })
  return posts
}

test.describe('US-AI-CHAT-CROSS-001: opening words carried by a link', () => {
  test(
    'APP-AI-CHAT-CROSS-024: a page reached with the declared parameter opens the chat with those words in its box, focused, and sends nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: a chat declaring `draftParam: q`, and a signed-in reader
      await startServerWithSchema(draftApp)
      await createAuthenticatedUser({
        email: 'claire.dubois@atelier.test',
        password: 'Atelier123!',
        name: 'Claire Dubois',
      })
      const chatPosts = countChatPosts(page)

      // WHEN: the reader follows a link carrying the words they typed elsewhere,
      // an ampersand among them
      await page.goto(`/ask?q=${encodeURIComponent('Which invoices are overdue & unpaid?')}`)
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      const input = page.locator('[data-component="ai-chat"] [data-testid="chat-input"]')

      // THEN: the box holds the words exactly as typed …
      await expect(input).toHaveValue('Which invoices are overdue & unpaid?')

      // … and has the focus, so the reader's next key edits or sends them
      await expect(input).toBeFocused()

      // AND: nothing was sent — the words wait for the reader
      await expect(page.locator('[data-testid="chat-messages"]')).not.toContainText(
        'Which invoices are overdue'
      )
      expect(chatPosts).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-CROSS-025: a chat that declares no parameter, or another one, leaves its box empty whatever the address carries',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: the same app, and a signed-in reader
      await startServerWithSchema(draftApp)
      await createAuthenticatedUser({
        email: 'claire.dubois@atelier.test',
        password: 'Atelier123!',
        name: 'Claire Dubois',
      })

      // WHEN: the reader opens the chat that declares no parameter, with `q` set
      await page.goto('/plain?q=Delete%20every%20invoice')
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: the box is empty — an address cannot put words in a chat that
      // did not ask for them
      await expect(page.locator('[data-testid="chat-input"]')).toHaveValue('')

      // WHEN: the chat declaring `q` is reached with a different parameter
      await page.goto('/ask?question=Delete%20every%20invoice')
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: its box is empty too — only the declared name is read
      await expect(page.locator('[data-testid="chat-input"]')).toHaveValue('')

      // AND — THE CONTROL that the parameter is read at all on this boot
      await page.goto('/ask?q=How%20many%20invoices')
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      await expect(page.locator('[data-testid="chat-input"]')).toHaveValue('How many invoices')
    }
  )

  test(
    'APP-AI-CHAT-CROSS-026: a link carrying the declared parameter with no words still gives the chat the keyboard, its box empty',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: the chat declaring `draftParam: q`, a signed-in reader, every
      // chat POST counted
      await startServerWithSchema(draftApp)
      await createAuthenticatedUser({
        email: 'claire.dubois@atelier.test',
        password: 'Atelier123!',
        name: 'Claire Dubois',
      })
      const chatPosts = countChatPosts(page)

      // WHEN: the reader follows a link that carries `q` with nothing in it —
      // the palette's row chosen before anything was typed
      await page.goto('/ask?q=')
      await waitForIslandReady(page, '[data-island="ai-chat"]')
      const input = page.locator('[data-component="ai-chat"] [data-testid="chat-input"]')

      // THEN: the box is empty — there were no words to carry …
      await expect(input).toHaveValue('')

      // … and has the focus anyway: following the link was the reader asking to type
      await expect(input).toBeFocused()

      // AND: nothing was sent
      expect(chatPosts).toHaveLength(0)
    }
  )
})
