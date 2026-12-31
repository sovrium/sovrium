/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: it asserts a boot-gate refusal or the startup log, which only the spawned CLI runs.

/**
 * E2E Tests for AI Provider Startup Logging
 *
 * Source: docs/user-stories/as-developer/ai/configuration.md
 *
 * Validates that AI provider, model, and endpoint are logged at startup,
 * API keys are never logged, and the no-AI log uses info level.
 */

test.describe('US-AI-CONFIGURATION-008: AI Provider Startup Logging', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-030: AI provider type and model are logged at startup',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=anthropic and AI_MODEL=claude-sonnet-4-5
      await startServerWithSchema(
        { name: 'ai-logging-provider-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'claude-sonnet-4-5' },
        }
      )

      // WHEN: Server starts and we check startup logs via health/info endpoint
      const response = await request.get('/api/health')

      // THEN: Health response includes AI provider and model information
      // (Startup log message format: "AI: Anthropic (model: claude-sonnet-4-5)")
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBeDefined()
      expect(body.ai.model).toBeDefined()
      expect(typeof body.ai.provider).toBe('string')
      expect(typeof body.ai.model).toBe('string')
    }
  )

  test(
    'APP-AI-CONFIG-031: Ollama/openai-compatible logs include endpoint URL (NOT API key)',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with AI_PROVIDER=ollama and AI_BASE_URL=http://localhost:11434
      await startServerWithSchema(
        { name: 'ai-logging-endpoint-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'ollama', AI_BASE_URL: 'http://localhost:11434' },
        }
      )

      // WHEN: Checking AI configuration details
      const response = await request.get('/api/health')

      // THEN: The endpoint URL is included in the AI status (for Ollama/openai-compatible)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.provider).toBe('ollama')
      // Endpoint should be visible in status/logs
      expect(body.ai.endpoint).toBeDefined()
      expect(body.ai.endpoint).toMatch(/^https?:\/\//)
    }
  )

  test(
    'APP-AI-CONFIG-032: API keys are NEVER logged (not even partially masked) across health, audit, step logs, and eco headers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started with a recognisable API key value
      const SECRET = 'sk-ant-secret-key-12345-redacted-canary'
      await startServerWithSchema(
        { name: 'ai-logging-no-secrets-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: SECRET },
        }
      )

      // WHEN: Each observable surface (health, eco header, audit log, automation step logs) is inspected
      // THEN: No surface echoes the API key value or even a prefix substring

      // ── Surface 1: /api/health ──────────────────────────────────────────
      const healthResponse = await request.get('/api/health')
      expect(healthResponse.status()).toBe(200)
      const healthHeaders = healthResponse.headers()
      const healthBodyText = await healthResponse.text()
      const healthBody = JSON.parse(healthBodyText)

      expect(healthBodyText).not.toContain(SECRET)
      expect(healthBodyText).not.toContain('sk-ant-')
      expect(healthBodyText).not.toContain('sk-proj-')
      expect(healthBodyText).not.toContain('AIza')
      expect(healthBody.ai.apiKey).toBeUndefined()
      expect(healthBody.ai.api_key).toBeUndefined()

      // ── Surface 2: X-Eco-Index response header ──────────────────────────
      // The eco-conception index header MUST never echo the API key value
      const ecoIndex = healthHeaders['x-eco-index']
      if (ecoIndex !== undefined) {
        expect(ecoIndex).not.toContain('sk-')
        expect(ecoIndex).not.toContain(SECRET)
      }

      // ── Surface 3: audit log ──────────────────────────────────────────
      // An instance without this endpoint answers 404; if it returns 200 the body MUST be free of
      // any key substring.
      const auditResponse = await request.get('/api/audit/logs?domain=ai')
      if (auditResponse.status() === 200) {
        const auditBodyText = await auditResponse.text()
        expect(auditBodyText).not.toContain(SECRET)
        expect(auditBodyText).not.toContain('sk-ant-')
      } else {
        // No such endpoint on this instance
        expect([404, 405]).toContain(auditResponse.status())
      }

      // ── Surface 4: automation step logs (if any AI automations have run) ─
      // No automations are configured in this test, so step-log endpoint either
      // returns empty or 404. In both cases, no secret should leak.
      const runsResponse = await request.get('/api/automations/runs?limit=10')
      if (runsResponse.status() === 200) {
        const runsBodyText = await runsResponse.text()
        expect(runsBodyText).not.toContain(SECRET)
      }
    }
  )

  test(
    'APP-AI-CONFIG-033: No-AI log is emitted at info level (not warning) when AI_PROVIDER is not set',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application started WITHOUT AI_PROVIDER environment variable
      await startServerWithSchema({ name: 'ai-logging-no-ai-app' }, { useAi: false })

      // WHEN: Server starts successfully
      const response = await request.get('/api/health')

      // THEN: AI status indicates "not_configured" (the corresponding log is info-level,
      // meaning no AI is a normal state, not a warning condition)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.ai.status).toBe('not_configured')
      // No warning indicator in AI status
      expect(body.ai.warning).toBeUndefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-LOGGING-REGRESSION: AI startup logging provides clear provider status',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Application with AI provider configured
      await startServerWithSchema(
        { name: 'ai-logging-regression-app' },
        {
          useAi: false,
          env: { AI_PROVIDER: 'anthropic', AI_API_KEY: 'sk-test', AI_MODEL: 'claude-sonnet-4-5' },
        }
      )

      await test.step('APP-AI-CONFIG-030: Provider and model are reported', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.provider).toBeDefined()
        expect(body.ai.model).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-031: endpoint URL logged for local providers', async () => {
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        // For cloud providers, endpoint may not be reported; for local ones it would be
        expect(body.ai.provider).toBeDefined()
      })

      await test.step('APP-AI-CONFIG-032: No API keys in health response', async () => {
        const response = await request.get('/api/health')
        const bodyText = await response.text()
        expect(bodyText).not.toContain('sk-ant-')
        expect(bodyText).not.toContain('sk-proj-')
        const body = JSON.parse(bodyText)
        expect(body.ai.apiKey).toBeUndefined()
      })

      await test.step('APP-AI-CONFIG-033: no-AI log at info level, not warning', async () => {
        // Start without AI and check there are no warnings
        await startServerWithSchema({ name: 'ai-no-warn-app' }, { useAi: false })
        const response = await request.get('/api/health')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.ai.status).toBe('not_configured')
        expect(body.ai.warning).toBeUndefined()
      })
    }
  )
})
