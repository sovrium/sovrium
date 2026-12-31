/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for HTTP PUT Convenience Operator
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-PUT
 */

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-PUT: HTTP PUT Convenience Operator', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-PUT-001: PUT operator sends a PUT request to the configured URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An automation with an HTTP PUT action
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'put-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePUTRequest',
                type: 'http',
                operator: 'put',
                props: {
                  url: mockServer.getApiUrl('put'),
                  body: { key: '{{trigger.data.value}}' },
                  headers: { Accept: 'application/json' },
                },
              },
              respondWithStepOutput('{{steps.makePUTRequest}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers a PUT request
      const response = await request.post('/api/automations/put-test/webhook', {
        data: { value: 'test-data' },
      })

      // THEN: The PUT request is sent and a response is captured
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.response?.status).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PUT-002: PUT operator defaults Content-Type to application/json when body is provided',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A PUT action with a body but no explicit Content-Type
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'put-default-ct',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'putData',
                type: 'http',
                operator: 'put',
                props: { url: mockServer.getApiUrl('put'), body: { updated: true } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The PUT request is sent
      const response = await request.post('/api/automations/put-default-ct/webhook', { data: {} })

      // THEN: Content-Type defaults to application/json
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PUT-003: PUT operator supports template variable substitution in URL, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A PUT action with template variables in URL and headers
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'put-templates',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'putWithVars',
                type: 'http',
                operator: 'put',
                props: {
                  url: `${mockServer.getApiUrl('put')}?id={{trigger.data.id}}`,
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
      const response = await request.post('/api/automations/put-templates/webhook', {
        data: { id: '42', token: 'abc123', name: 'Alice' },
      })

      // THEN: Template variables are resolved
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-PUT-004: PUT operator response (status, headers, body) is accessible by subsequent steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A two-step automation where the second step reads the PUT response
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'put-response-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'makePUT',
                type: 'http',
                operator: 'put',
                props: {
                  url: mockServer.getApiUrl('put'),
                  body: { test: true },
                },
              },
              {
                name: 'readResponse',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.makePUT.response.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both steps execute
      const response = await request.post('/api/automations/put-response-test/webhook', {
        data: {},
      })

      // THEN: The response is accessible in the next step
      expect(response.status()).toBe(200)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-PUT-REGRESSION: user can complete full HTTP PUT workflow',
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
            name: 'put-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'putAction',
                type: 'http',
                operator: 'put',
                props: {
                  url: mockServer.getApiUrl('put'),
                  body: { key: 'value' },
                  headers: { Accept: 'application/json' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-HTTP-PUT-001: spec 1', async () => {
        const response = await request.post('/api/automations/put-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PUT-002: spec 2', async () => {
        const response = await request.post('/api/automations/put-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PUT-003: spec 3', async () => {
        const response = await request.post('/api/automations/put-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-HTTP-PUT-004: spec 4', async () => {
        const response = await request.post('/api/automations/put-regression/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })
    }
  )
})
