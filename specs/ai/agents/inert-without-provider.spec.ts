/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Inert Agents When No AI Provider Is Resolvable (DEC-057)
 *
 * Source: docs/user-stories/as-developer/ai/agents/inert-without-provider.md
 *         (US-AI-AGENTS-INERT-WITHOUT-PROVIDER)
 *
 * Clicking "Deploy" on a template WITHOUT an AI key must yield a working app with the assistant
 * simply switched off, not a boot crash.
 *
 * So agents boot INERT when no AI provider can be resolved (`AI_PROVIDER` unset or empty)
 * (declared + discoverable, but not runnable), the server logs one clear warning naming the
 * missing env var, and agent-backed surfaces degrade gracefully (503 / an "unavailable" panel
 * notice), never a 500 or a blank/hung panel.
 *
 * Boundary: the inert path fires ONLY when the operator made no AI choice at all (`AI_PROVIDER`
 * unset/empty). An explicitly-chosen-but-misconfigured provider (`AI_PROVIDER=x` with a missing
 * key / base URL / model) still fails loud at startup — see
 * specs/ai/configuration/ai-missing-api-key-fails-startup.spec.ts (US-AI-CONFIGURATION-012) and
 * APP-AI-CONFIG-018.
 *
 * What each observable reads: `body.ai.warnings[]` of the health endpoint, the 503 of the agent
 * execute and chat routes, and the degraded state of the `ai-chat` panel.
 */

/**
 * App declaring one agent AND surfacing it through an `ai-chat` page panel bound to that agent.
 * Booted with `{ useAi: false }` this is the exact "template with agents, deployed without an AI
 * key" shape. `auth` is present because agents still require RBAC (APP-AI-AGENT-CROSS-001).
 */
const inertAgentApp = {
  name: 'inert-agents-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
  },
  agents: [
    {
      name: 'assistant',
      role: 'member',
      systemPrompt: 'You are a helpful in-app assistant.',
    },
  ],
  pages: [
    {
      id: '1',
      name: 'assistant',
      path: '/',
      components: [{ type: 'ai-chat', props: { agent: 'assistant' } }],
    },
  ],
} as const

/**
 * The same app, bilingual (English default, French second), so the inert notice
 * can be read on both the `/` and `/fr/` pages (APP-AI-AGENT-INERT-008).
 */
const bilingualInertAgentApp = {
  ...inertAgentApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    fallback: 'en',
  },
}

test.describe('US-AI-AGENTS-INERT-WITHOUT-PROVIDER: Inert Agents When No AI Provider', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-INERT-001: agents declared with no AI provider boot INERT (no crash) and health surfaces a clear warning',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: an app that declares an agent, started with no AI provider (AI_PROVIDER unset).
      // DEC-057 boots it.
      await startServerWithSchema(inertAgentApp, { useAi: false })

      // WHEN: an operator queries the health endpoint (the app declares auth,
      // so the AI detail is served to an admin session only)
      await createAuthenticatedAdmin({ email: 'operator@example.com' })
      const response = await request.get('/api/health')

      // THEN: the server booted (no crash) and reports AI as not configured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.status).toBe('not_configured')

      // AND: a clear one-line warning is surfaced (the same message is logged at
      // WARN at startup) naming the missing env var AND stating agents are inert
      expect(Array.isArray(body.ai.warnings)).toBe(true)
      expect(
        (body.ai.warnings as string[]).some((w) => /AI_PROVIDER/i.test(w) && /agent|inert/i.test(w))
      ).toBe(true)

      // Readback: no AI requests are made while the provider is disabled
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-INERT-002: an inert agent is still listed by GET /api/agents (declared, just not runnable)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: an inert-agent app booted without an AI provider
      await startServerWithSchema(inertAgentApp, { useAi: false })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: the agent collection is listed
      const response = await request.get('/api/agents')

      // THEN: the declared agent is discoverable (listing does not require AI)
      expect(response.status()).toBe(200)
      const agents = await response.json()
      expect(Array.isArray(agents)).toBe(true)
      expect((agents as Array<{ name?: string }>).some((a) => a.name === 'assistant')).toBe(true)
    }
  )

  test(
    'APP-AI-AGENT-INERT-003: POST /api/agents/:name/chat returns 503 (graceful, never 500) when inert',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: an inert-agent app booted without an AI provider
      await startServerWithSchema(inertAgentApp, { useAi: false })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: a chat turn is sent to the inert agent
      const response = await request.post('/api/agents/assistant/chat', {
        data: { message: 'Hello' },
      })

      // THEN: the request degrades gracefully with 503 (the chat route already
      // documents "503 AI provider not configured") — never a 500 or a hang
      expect(response.status()).toBe(503)
      const body = await response.json()
      expect(typeof body.error).toBe('string')
      expect(body.error).toMatch(/provider|configured|unavailable/i)

      // Readback: no AI call was attempted against a non-existent provider
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-INERT-004: POST /api/agents/:name/execute returns 503 (graceful, never 500) when inert',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: an inert-agent app booted without an AI provider
      await startServerWithSchema(inertAgentApp, { useAi: false })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: an action is executed on the inert agent
      const response = await request.post('/api/agents/assistant/execute', {
        data: { message: 'Summarise the latest tickets' },
      })

      // THEN: execution degrades gracefully with 503 — never a 500
      expect(response.status()).toBe(503)
      const body = await response.json()
      expect(typeof body.error).toBe('string')
      expect(body.error).toMatch(/provider|configured|unavailable/i)

      // Readback: no AI call was attempted
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-AGENT-INERT-005: an ai-chat panel bound to an inert agent shows an "unavailable" notice with no live send control',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inert-agent app whose home page embeds an ai-chat panel bound to
      // the (inert) agent, booted without an AI provider
      await startServerWithSchema(inertAgentApp, { useAi: false })

      // WHEN: a visitor opens the page hosting the panel
      await page.goto('/')

      // THEN: the panel renders (page is 200, not a 500 and not a blank container)
      const container = page.locator('[data-component="ai-chat"]')
      await expect(container).toBeVisible()

      // AND: it shows the degraded "not configured / unavailable" notice instead of
      // a live input, so a user is never left staring at a chat box that silently
      // fails on send
      await expect(page.getByText(/not configured|unavailable/i)).toBeVisible()

      // AND: no interactive send control is offered while the assistant is inert
      await expect(page.locator('[data-testid="chat-send"]')).toHaveCount(0)
    }
  )

  test(
    'APP-AI-AGENT-INERT-006: with a resolvable AI provider, the same agent executes normally (behavior unchanged)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: the SAME app, but booted WITH an AI provider (the fixture wires the
      // AI mock and sets AI_PROVIDER by default)
      await startServerWithSchema(inertAgentApp)
      await createAuthenticatedMember({ email: 'member@example.com' })
      await ai.seedResponse('Hello', 'Hi there! How can I help?')

      // WHEN: a chat turn is sent to the (now active) agent
      const response = await request.post('/api/agents/assistant/chat', {
        data: { message: 'Hello' },
      })

      // THEN: the agent responds normally — the inert path never interferes when a
      // provider is configured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(typeof body.reply).toBe('string')
      expect(body.reply.length).toBeGreaterThan(0)

      // Readback: the AI provider was actually called
      expect(await ai.getLastRequest()).toBeDefined()
    }
  )

  test(
    'APP-AI-AGENT-INERT-007: A CONFIGURED provider that fails must surface as an error status — never HTTP 200 with the provider error pasted into `reply`',
    { tag: ['@spec', '@domain:ai'] },
    async ({ ai, startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: An agent app with a provider that IS configured and IS reachable,
      // but fails the turn (the local Ollama daemon answers 404 for it).
      //
      // What must not happen is the provider error RETURNED AS THE REPLY STRING, an HTTP 200 and
      // a chat bubble reading like an assistant turn. A UI cannot distinguish that from a real
      // answer, so it would offer no error banner and no retry, and `/api/health` still reports
      // the provider as reachable.
      //
      // This spec does not prescribe WHICH status; it forbids the silent one.
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(inertAgentApp, {
        useAi: true,
        env: { AI_PROVIDER: 'ollama', AI_BASE_URL: ollamaEnv.AI_BASE_URL! },
      })
      await ai.seedErrorResponse('Hello', 404, 'model not found')
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: A chat turn is sent to the agent
      const response = await request.post('/api/agents/assistant/chat', {
        data: { message: 'Hello', sessionId: 'inert007' },
      })

      // THEN: The failure is reported as a failure…
      expect(
        response.status(),
        'a provider failure must not be reported as a successful turn'
      ).not.toBe(200)

      // …by the provider, not by the route: the turn did reach the model, so the
      // status above is the provider's failure and not a refusal (an agent the
      // caller may not use also answers 404)
      expect(await ai.getChatRequests()).not.toHaveLength(0)

      // …and no provider diagnostic is ever handed to the caller as an
      // assistant message.
      const body = await response.json()
      expect(typeof body.reply === 'string' ? body.reply : '').not.toMatch(
        /could not reach|AI provider error|HTTP \d{3}/i
      )
    }
  )

  // A notice saying only that the chat is unavailable would leave the operator guessing which
  // setting is missing. The contract is that it names the variables to set: `AI_PROVIDER`, and
  // `AI_API_KEY` for a hosted provider. A variable name is not translated, so the French page
  // names the same two.
  test(
    'APP-AI-AGENT-INERT-008: the notice of an ai-chat panel with no AI provider names the variables to set, AI_PROVIDER and AI_API_KEY, in every language',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the inert-agent app, bilingual, booted with no AI provider — the
      // state of a template deployed without an AI key
      await startServerWithSchema(bilingualInertAgentApp, { useAi: false })

      // WHEN: the operator opens the page hosting the assistant panel
      await page.goto('/')

      // THEN: the panel's status line names both variables to set
      const notice = page.locator('[data-component="ai-chat"]').getByRole('status')
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('AI_PROVIDER')
      await expect(notice).toContainText('AI_API_KEY')

      // AND: the French page names the same variables, untranslated
      await page.goto('/fr/')
      const noticeFr = page.locator('[data-component="ai-chat"]').getByRole('status')
      await expect(noticeFr).toContainText('AI_PROVIDER')
      await expect(noticeFr).toContainText('AI_API_KEY')

      // AND: still no live send control is offered
      await expect(page.locator('[data-testid="chat-send"]')).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-AGENT-INERT-REGRESSION: agents boot inert without a provider and degrade gracefully across every surface',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      ai,
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: an inert-agent app booted without an AI provider
      await startServerWithSchema(inertAgentApp, { useAi: false })

      await test.step('APP-AI-AGENT-INERT-001: boots inert + health warning', async () => {
        // The app declares auth, so the AI detail is read through an admin
        // session; the member the later steps act as signs in afterwards.
        await createAuthenticatedAdmin({ email: 'operator@example.com' })
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.status).toBe('not_configured')
        expect(
          (body.ai.warnings as string[]).some(
            (w) => /AI_PROVIDER/i.test(w) && /agent|inert/i.test(w)
          )
        ).toBe(true)
        expect(await ai.getRequests()).toHaveLength(0)
        await signOut()
        await createAuthenticatedMember({ email: 'member@example.com' })
      })

      await test.step('APP-AI-AGENT-INERT-002: GET /api/agents lists the inert agent', async () => {
        const response = await request.get('/api/agents')
        expect(response.status()).toBe(200)
        const agents = await response.json()
        expect((agents as Array<{ name?: string }>).some((a) => a.name === 'assistant')).toBe(true)
      })

      await test.step('APP-AI-AGENT-INERT-003: chat returns 503 when inert', async () => {
        const response = await request.post('/api/agents/assistant/chat', {
          data: { message: 'Hello' },
        })
        expect(response.status()).toBe(503)
        const body = await response.json()
        expect(body.error).toMatch(/provider|configured|unavailable/i)
      })

      await test.step('APP-AI-AGENT-INERT-004: execute returns 503 when inert', async () => {
        const response = await request.post('/api/agents/assistant/execute', {
          data: { message: 'Summarise the latest tickets' },
        })
        expect(response.status()).toBe(503)
        const body = await response.json()
        expect(body.error).toMatch(/provider|configured|unavailable/i)
      })

      await test.step('APP-AI-AGENT-INERT-005: ai-chat panel shows the unavailable notice', async () => {
        await page.goto('/')
        const container = page.locator('[data-component="ai-chat"]')
        await expect(container).toBeVisible()
        await expect(page.getByText(/not configured|unavailable/i)).toBeVisible()
        await expect(page.locator('[data-testid="chat-send"]')).toHaveCount(0)
      })

      await test.step('APP-AI-AGENT-INERT-008: the inert notice names AI_PROVIDER and AI_API_KEY in every language', async () => {
        // Re-boot the same app, bilingual and still without a provider, so the
        // notice can be read on the English and the French page.
        await startServerWithSchema(bilingualInertAgentApp, { useAi: false })
        await page.goto('/')
        const notice = page.locator('[data-component="ai-chat"]').getByRole('status')
        await expect(notice).toBeVisible()
        await expect(notice).toContainText('AI_PROVIDER')
        await expect(notice).toContainText('AI_API_KEY')
        await page.goto('/fr/')
        const noticeFr = page.locator('[data-component="ai-chat"]').getByRole('status')
        await expect(noticeFr).toContainText('AI_PROVIDER')
        await expect(noticeFr).toContainText('AI_API_KEY')
        await expect(page.locator('[data-testid="chat-send"]')).toHaveCount(0)
      })

      await test.step('APP-AI-AGENT-INERT-006: with a provider configured, the agent responds normally', async () => {
        // Re-boot the same app WITH an AI provider to prove the inert path never
        // interferes when a provider is resolvable.
        await startServerWithSchema(inertAgentApp)
        // A distinct address: the re-boot rebuilds the server but not the
        // database, so the identity signed up above is still on `auth.user` and
        // registering it a second time is a 422.
        await createAuthenticatedMember({ email: 'provider-member@example.com' })
        await ai.seedResponse('Hello', 'Hi there! How can I help?')
        const response = await request.post('/api/agents/assistant/chat', {
          data: { message: 'Hello' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(typeof body.reply).toBe('string')
        expect(await ai.getLastRequest()).toBeDefined()
      })

      // LAST: this step RE-BOOTS with a resolvable AI_PROVIDER, which is the opposite posture
      // from every step above -- so it replaces the server and nothing may follow it.
      await test.step('APP-AI-AGENT-INERT-007: a CONFIGURED provider that fails surfaces as an error status, never a 200 with the error pasted into `reply`', async () => {
        // The local Ollama daemon answers 404 for the turn.
        const ollamaEnv = ai.getEnv({ provider: 'ollama' })
        await startServerWithSchema(inertAgentApp, {
          useAi: true,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: ollamaEnv.AI_BASE_URL! },
        })
        await ai.clearResponses()
        await ai.clearRequests()
        await ai.seedErrorResponse('Hello', 404, 'model not found')
        await createAuthenticatedMember({ email: 'member-inert007@example.com' })

        const response = await request.post('/api/agents/assistant/chat', {
          data: { message: 'Hello', sessionId: 'inert007-regression' },
        })

        // The failure is reported as a failure. This criterion does not prescribe
        // WHICH status; it forbids the silent one.
        expect(
          response.status(),
          'a provider failure must not be reported as a successful turn'
        ).not.toBe(200)
        // The turn reached the model: the status is the provider's failure, not a
        // refusal by the route.
        expect(await ai.getChatRequests()).not.toHaveLength(0)

        // ...and no provider diagnostic is handed to the caller as an assistant
        // message. A UI cannot tell that from a real answer, so it offers no
        // error banner and no retry.
        const body = await response.json()
        expect(typeof body.reply === 'string' ? body.reply : '').not.toMatch(
          /could not reach|AI provider error|HTTP \d{3}/i
        )
      })
    }
  )
})
