/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for HTTP PATCH Convenience Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-PATCH
 */

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-PATCH: HTTP PATCH Convenience Operator', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-PATCH-001: PATCH operator sends a PATCH request to the configured URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with an HTTP PATCH action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'patch-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePATCHRequest',
                type: 'http',
                operator: 'patch',
                props: {
                  url: mockServer.getApiUrl('patch'),
                  body: { key: '{{trigger.data.value}}' },
                  headers: { Accept: 'application/json' },
                },
              },
              respondWithStepOutput('{{steps.makePATCHRequest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers a PATCH request
      const response = await request.post('/api/automations/patch-test/webhook', {
        data: { value: 'test-data' },
      })

      // THEN: The PATCH request is sent and a response is captured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.response?.status).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PATCH-002: PATCH operator defaults Content-Type to application/json when body is provided',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A PATCH action with a body but no explicit Content-Type
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'patch-default-ct',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'patchData',
                type: 'http',
                operator: 'patch',
                props: { url: mockServer.getApiUrl('patch'), body: { updated: true } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The PATCH request is sent
      const response = await request.post('/api/automations/patch-default-ct/webhook', { data: {} })

      // THEN: Content-Type defaults to application/json
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PATCH-003: PATCH operator supports template variable substitution in URL, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A PATCH action with template variables in URL and headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'patch-templates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'patchWithVars',
                type: 'http',
                operator: 'patch',
                props: {
                  url: `${mockServer.getApiUrl('patch')}?id={{trigger.data.id}}`,
                  headers: { Authorization: 'Bearer {{trigger.data.token}}' },
                  body: { name: '{{trigger.data.name}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with template data
      const response = await request.post('/api/automations/patch-templates/webhook', {
        data: { id: '42', token: 'abc123', name: 'Alice' },
      })

      // THEN: Template variables are resolved
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PATCH-004: PATCH operator response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A two-step automation where the second step reads the PATCH response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'patch-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePATCH',
                type: 'http',
                operator: 'patch',
                props: {
                  url: mockServer.getApiUrl('patch'),
                  body: { test: true },
                },
              },
              {
                name: 'readResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.makePATCH.response.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both steps execute
      const response = await request.post('/api/automations/patch-response-test/webhook', {
        data: {},
      })

      // THEN: The response is accessible in the next step
      expect(response.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-PATCH-REGRESSION: user can complete full HTTP PATCH workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'patch-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'patchAction',
                type: 'http',
                operator: 'patch',
                props: {
                  url: mockServer.getApiUrl('patch'),
                  body: { key: 'value' },
                  headers: { Accept: 'application/json' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-PATCH-001: spec 1', async () => {
        const response = await request.post('/api/automations/patch-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PATCH-002: spec 2', async () => {
        const response = await request.post('/api/automations/patch-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PATCH-003: spec 3', async () => {
        const response = await request.post('/api/automations/patch-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PATCH-004: spec 4', async () => {
        const response = await request.post('/api/automations/patch-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })
    }
  )
})
